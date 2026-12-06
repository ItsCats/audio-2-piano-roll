# SPDX-License-Identifier: AGPL-3.0-only
"""
H1 networks: homr's segmentation network rebuilt in PyTorch, its smaller students, and their ONNX files.

homr 0.7.1 (https://github.com/liebharc/homr, AGPL-3.0-only) trains its segmentation network with
segmentation_models_pytorch: a U-Net with a ResNet-18 encoder, 6 classes, input [n, 3, 320, 320] in 0..255,
normalized inside the network with ImageNet's mean and std (homr: training/architecture/segmentation/model.py).
Its released ONNX file (segnet_308-...onnx) has the batch norms folded into the convolutions. SegUnet below is
the same layout written out by hand (no segmentation_models_pytorch needed):

    stem    7x7 conv, stride 2, ReLU, 3x3 max pool             -> 160 px (kept as a skip)
    layer1  2 residual blocks                                   ->  80 px (skip)
    layer2  2 residual blocks, stride 2 (1x1 shortcut conv)     ->  40 px (skip)
    layer3  the same                                            ->  20 px (skip)
    layer4  the same                                            ->  10 px
    decoder 5 x (nearest 2x upsampling, concatenate the skip, 2 x (3x3 conv, ReLU))
    head    3x3 conv to the 6 classes (logits)

Classes (homr inference_segnet.py): 0 background, 1 stems / rests / bar lines, 2 noteheads, 3 clefs / keys /
accidentals, 4 staff lines, 5 brackets and other long vertical lines.

The teacher has homr's channel widths; the students keep the layout with fewer channels, so the website's
reader can use their ONNX files unchanged (same input, output, names and value ranges).

This file is derived from homr's network definition (a modified version, AGPL-3.0-only); written for
Piano2Vision H1, 2026.
"""
from __future__ import annotations

import math

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MEAN = (0.485, 0.456, 0.406)  # applied to 0..255 input, exactly like homr's exported network
STD = (0.229, 0.224, 0.225)
CLASSES = 6
CLASS_NAMES = ["background", "stems_rests_barlines", "noteheads", "clefs_keys_accidentals", "staff_lines", "brackets_long_lines"]
WIN = 320

TEACHER_ENC = (64, 64, 128, 256, 512)
TEACHER_DEC = (256, 128, 64, 32, 16)


def widths(name: str) -> tuple[tuple[int, ...], tuple[int, ...]]:
    """Channel widths of a network by name: 'teacher', 'half', 'quarter' (never fewer than 8 channels)."""
    div = {"teacher": 1, "half": 2, "quarter": 4}[name]
    return tuple(max(8, c // div) for c in TEACHER_ENC), tuple(max(8, c // div) for c in TEACHER_DEC)


class Conv(nn.Module):
    """3x3 (or k x k) convolution, with a batch norm (students while training) or with a bias (folded)."""

    def __init__(self, cin: int, cout: int, k: int = 3, stride: int = 1, bn: bool = True):
        super().__init__()
        self.conv = nn.Conv2d(cin, cout, k, stride, k // 2, bias=not bn)
        self.bn = nn.BatchNorm2d(cout) if bn else None

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.conv(x)
        return self.bn(x) if self.bn is not None else x


class Block(nn.Module):
    """ResNet basic block."""

    def __init__(self, cin: int, cout: int, stride: int, bn: bool):
        super().__init__()
        self.c1 = Conv(cin, cout, 3, stride, bn)
        self.c2 = Conv(cout, cout, 3, 1, bn)
        self.down = Conv(cin, cout, 1, stride, bn) if (stride != 1 or cin != cout) else None

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        y = self.c2(F.relu(self.c1(x)))
        return F.relu(y + (self.down(x) if self.down is not None else x))


class Up(nn.Module):
    """U-Net decoder block: 2x nearest upsampling, concatenate the skip, two 3x3 conv + ReLU."""

    def __init__(self, cin: int, cskip: int, cout: int, bn: bool):
        super().__init__()
        self.c1 = Conv(cin + cskip, cout, 3, 1, bn)
        self.c2 = Conv(cout, cout, 3, 1, bn)

    def forward(self, x: torch.Tensor, skip: torch.Tensor | None) -> torch.Tensor:
        x = F.interpolate(x, scale_factor=2.0, mode="nearest")
        if skip is not None:
            x = torch.cat([x, skip], 1)
        return F.relu(self.c2(F.relu(self.c1(x))))


class SegUnet(nn.Module):
    def __init__(self, enc=TEACHER_ENC, dec=TEACHER_DEC, bn: bool = True):
        super().__init__()
        assert enc[0] == enc[1], "layer1 keeps the stem's width (as in ResNet-18)"
        self.enc, self.dec, self.has_bn = tuple(enc), tuple(dec), bn
        self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1), persistent=False)
        self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1), persistent=False)
        self.stem = Conv(3, enc[0], 7, 2, bn)
        self.layers = nn.ModuleList()
        for i in range(1, 5):
            cin = enc[i - 1] if i > 1 else enc[0]
            self.layers.append(nn.ModuleList([Block(cin, enc[i], 1 if i == 1 else 2, bn), Block(enc[i], enc[i], 1, bn)]))
        skips = [enc[3], enc[2], enc[1], enc[0], 0]
        ins = [enc[4]] + list(dec[:4])
        self.ups = nn.ModuleList([Up(ins[i], skips[i], dec[i], bn) for i in range(5)])
        self.head = nn.Conv2d(dec[4], CLASSES, 3, 1, 1, bias=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = (x - self.mean) / self.std
        f0 = F.relu(self.stem(x))
        x = F.max_pool2d(f0, 3, 2, 1)
        feats = [f0]
        for blocks in self.layers:
            for b in blocks:
                x = b(x)
            feats.append(x)
        f0, f1, f2, f3, _ = feats
        for up, skip in zip(self.ups, [f3, f2, f1, f0, None]):
            x = up(x, skip)
        return self.head(x)

    # ------------------------------------------------------------------ helpers

    def convs(self) -> list[nn.Module]:
        """Every convolution in the order of homr's ONNX graph (Conv modules and the head)."""
        out: list[nn.Module] = [self.stem]
        for blocks in self.layers:
            for b in blocks:
                out += [b.c1, b.c2] + ([b.down] if b.down is not None else [])
        for u in self.ups:
            out += [u.c1, u.c2]
        out.append(self.head)
        return out


def count_params(m: nn.Module) -> int:
    return sum(p.numel() for p in m.parameters())


def flops_per_window(m: SegUnet) -> float:
    """Multiply-adds x 2 of one 320 x 320 window (convolutions only; ReLU, pooling and adds are tiny)."""
    total = 0.0
    hooks = []

    def hook(mod, inp, out):
        nonlocal total
        k = mod.kernel_size[0] * mod.kernel_size[1]
        total += 2.0 * out.numel() / out.shape[0] * (mod.in_channels // mod.groups) * k

    for mod in m.modules():
        if isinstance(mod, nn.Conv2d):
            hooks.append(mod.register_forward_hook(hook))
    was = m.training
    m.eval()
    with torch.no_grad():
        m(torch.zeros(1, 3, WIN, WIN))
    m.train(was)
    for h in hooks:
        h.remove()
    return total


# ------------------------------------------------------------------ homr's ONNX file -> PyTorch


def load_onnx_convs(path: str) -> list[tuple[np.ndarray, np.ndarray, dict]]:
    """(weight, bias, attributes) of every Conv node of an ONNX segmentation file, in graph order.
    float16-stored weights (the website's '__fp16' + Cast files) are read back as float32."""
    import onnx
    from onnx import numpy_helper

    m = onnx.load(path)
    g = m.graph
    inits = {i.name: numpy_helper.to_array(i) for i in g.initializer}
    for n in g.node:  # X__fp16 -> Cast -> X
        if n.op_type == "Cast" and n.input[0] in inits:
            inits[n.output[0]] = inits[n.input[0]].astype(np.float32)
    out = []
    for n in g.node:
        if n.op_type == "Conv":
            attrs = {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}
            out.append((inits[n.input[1]].astype(np.float32), inits[n.input[2]].astype(np.float32), attrs))
    return out


def teacher_from_onnx(path: str) -> SegUnet:
    """homr's network as a PyTorch module (batch norms folded, like the ONNX file), weights from the file."""
    t = SegUnet(TEACHER_ENC, TEACHER_DEC, bn=False)
    convs = load_onnx_convs(path)
    mods = t.convs()
    if len(convs) != len(mods):
        raise ValueError(f"{path}: {len(convs)} convolutions, expected {len(mods)}")
    for mod, (w, b, attrs) in zip(mods, convs):
        conv = mod if isinstance(mod, nn.Conv2d) else mod.conv
        if tuple(conv.weight.shape) != w.shape or tuple(attrs.get("strides", [1, 1])) != conv.stride:
            raise ValueError(f"{path}: layer shape {w.shape} / stride {attrs.get('strides')} does not match {tuple(conv.weight.shape)} / {conv.stride}")
        with torch.no_grad():
            conv.weight.copy_(torch.from_numpy(w))
            conv.bias.copy_(torch.from_numpy(b))
    return t.eval()


# ------------------------------------------------------------------ batch norm folding


def folded(m: SegUnet) -> SegUnet:
    """The same network with every batch norm folded into its convolution (bn=False), for export."""
    out = SegUnet(m.enc, m.dec, bn=False)
    for src, dst in zip(m.convs(), out.convs()):
        if isinstance(src, nn.Conv2d):
            dst.weight.data.copy_(src.weight.data)
            dst.bias.data.copy_(src.bias.data)
            continue
        w = src.conv.weight.data.double()
        if src.bn is None:
            dst.conv.weight.data.copy_(w.float())
            dst.conv.bias.data.copy_(src.conv.bias.data)
            continue
        bn = src.bn
        s = bn.weight.data.double() / torch.sqrt(bn.running_var.data.double() + bn.eps)
        b0 = src.conv.bias.data.double() if src.conv.bias is not None else torch.zeros_like(s)
        dst.conv.weight.data.copy_((w * s.view(-1, 1, 1, 1)).float())
        dst.conv.bias.data.copy_(((b0 - bn.running_mean.data.double()) * s + bn.bias.data.double()).float())
    return out.eval()


# ------------------------------------------------------------------ student start: the teacher's strongest channels


def _groups(enc, dec):
    """Channel groups of the layout: (group name, size) and, per conv (graph order), its (in groups, out group).
    An 'in' entry is a list of (group, size) pieces in concatenation order; None = the 3 image channels."""
    G = {}

    def g(name, size):
        G[name] = size
        return name

    s0 = g("s0", enc[0])  # stem output = layer1 residual stream (identity shortcut)
    plan = [([None], s0)]  # stem
    stream = s0
    for i in range(1, 5):
        si = g(f"s{i}", enc[i]) if i > 1 else s0
        for k in range(2):
            mid = g(f"m{i}{k}", enc[i])
            cin = stream if k == 0 else si
            plan.append(([cin], mid))  # c1
            plan.append(([mid], si))  # c2
            if k == 0 and i > 1:
                plan.append(([cin], si))  # 1x1 shortcut
        stream = si
    # layer1's output shares s0 with the stem, so both skips at 80 px and 160 px are group s0
    skips = ["s3", "s2", "s0", "s0", None]
    x = "s4"
    for j in range(5):
        mid, out = g(f"d{j}a", dec[j]), g(f"d{j}", dec[j])
        plan.append(([x] + ([skips[j]] if skips[j] else []), mid))
        plan.append(([mid], out))
        x = out
    plan.append(([x], "classes"))
    return G, plan


def pick_channels(teacher: SegUnet, enc, dec) -> dict[str, np.ndarray]:
    """For each channel group, the indices of the teacher's channels to keep: the largest
    (producer weight norm) x (consumer weight norm), summed over every conv writing / reading the group."""
    G, plan = _groups(teacher.enc, teacher.dec)
    Gs, _ = _groups(enc, dec)
    prod = {k: np.zeros(v) for k, v in G.items()}
    cons = {k: np.zeros(v) for k, v in G.items()}
    for mod, (ins, out) in zip(teacher.convs(), plan):
        conv = mod if isinstance(mod, nn.Conv2d) else mod.conv
        w = conv.weight.detach().double().numpy()
        if out in prod:
            prod[out] += (w.reshape(w.shape[0], -1) ** 2).sum(1)
        off = 0
        for name in ins:
            n = 3 if name is None else G[name]
            if name is not None:
                cons[name] += (w[:, off:off + n] ** 2).sum((0, 2, 3))
            off += n
    keep = {}
    for k, n in Gs.items():
        score = np.sqrt(prod[k]) * np.sqrt(cons[k])
        keep[k] = np.sort(np.argsort(-score, kind="stable")[:n])
    return keep


@torch.no_grad()
def student_from_teacher(teacher: SegUnet, enc, dec, calib: torch.Tensor | None) -> SegUnet:
    """A student (with batch norms) that starts as the teacher cut down to its strongest channels.
    With a calibration batch, every batch norm is set so that it passes its input through unchanged
    on such data (its statistics are measured), so the student starts as exactly that cut-down network."""
    keep = pick_channels(teacher, enc, dec)
    G, plan = _groups(teacher.enc, teacher.dec)
    cut = SegUnet(enc, dec, bn=False)
    for tm, cm, (ins, out) in zip(teacher.convs(), cut.convs(), plan):
        tc = tm if isinstance(tm, nn.Conv2d) else tm.conv
        cc = cm if isinstance(cm, nn.Conv2d) else cm.conv
        w, b = tc.weight.data, tc.bias.data
        oi = torch.arange(CLASSES) if out == "classes" else torch.from_numpy(keep[out])
        idx, off = [], 0
        for name in ins:
            n = 3 if name is None else G[name]
            idx.append(torch.arange(3) if name is None else torch.from_numpy(keep[name]) + off)
            off += n
        ii = torch.cat(idx)
        cc.weight.data.copy_(w[oi][:, ii])
        cc.bias.data.copy_(b[oi])
    stu = SegUnet(enc, dec, bn=True)
    stats = {}
    if calib is not None:
        hooks = []
        for i, cm in enumerate(cut.convs()[:-1]):
            def h(mod, inp, outp, i=i):
                y = outp.double() - mod.conv.bias.double().view(1, -1, 1, 1)
                stats[i] = (y.mean((0, 2, 3)), y.var((0, 2, 3), unbiased=False))
            hooks.append(cm.register_forward_hook(h))
        cut.eval()(calib)
        for h_ in hooks:
            h_.remove()
    for i, (cm, sm) in enumerate(zip(cut.convs(), stu.convs())):
        if isinstance(cm, nn.Conv2d):
            sm.weight.data.copy_(cm.weight.data)
            sm.bias.data.copy_(cm.bias.data)
            continue
        sm.conv.weight.data.copy_(cm.conv.weight.data)
        bias = cm.conv.bias.data
        if i in stats:
            mu, var = stats[i]
            var = var.clamp(min=1e-6)
            sm.bn.running_mean.copy_(mu.float())
            sm.bn.running_var.copy_(var.float())
            sm.bn.weight.copy_(torch.sqrt(var + sm.bn.eps).float())
            sm.bn.bias.copy_((mu.double() + bias.double()).float())
        else:
            sm.bn.bias.copy_(bias)
    return stu


# ------------------------------------------------------------------ ONNX export (written directly, opset 17)


def to_onnx(m: SegUnet, path: str, fp16_weights: bool = True, small: int = 1024) -> None:
    """Writes the network (batch norms folded) as ONNX opset 17 with the shipped file's contract: input
    'input' [batch_size, 3, 320, 320] float32 (0..255), output 'output' [batch_size, 6, 320, 320] logits.
    With fp16_weights, every weight of at least `small` values is stored as float16 under '<name>__fp16' and
    cast back to float32 inside the graph by a node 'cast_<name>' (the same layout as the website's
    segnet.fp16w.onnx, tests/homr/convert_models.py fp16_storage, which src/lib/omr/homr/fp16w.ts expands)."""
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    f = folded(m) if m.has_bn else m.eval()
    inits, nodes, casts = [], [], []

    def const(name: str, arr: np.ndarray) -> str:
        arr = np.ascontiguousarray(arr)
        if fp16_weights and arr.dtype == np.float32 and arr.size >= small:
            h = arr.astype(np.float16)
            if not np.all(np.isfinite(h)):
                raise ValueError(f"{name} overflows float16")
            inits.append(numpy_helper.from_array(h, name + "__fp16"))
            casts.append(helper.make_node("Cast", [name + "__fp16"], [name], to=TensorProto.FLOAT, name="cast_" + name))
        else:
            inits.append(numpy_helper.from_array(arr, name))
        return name

    count = [0]

    def conv(x: str, mod: nn.Module, name: str, out: str | None = None) -> str:
        c = mod if isinstance(mod, nn.Conv2d) else mod.conv
        w = const(name + ".weight", c.weight.detach().numpy().astype(np.float32))
        b = const(name + ".bias", c.bias.detach().numpy().astype(np.float32))
        k = c.kernel_size[0]
        y = out or f"{name}_out"
        nodes.append(helper.make_node("Conv", [x, w, b], [y], name=name, kernel_shape=[k, k], strides=list(c.stride),
                                      pads=[k // 2] * 4, dilations=[1, 1], group=1))
        return y

    def relu(x: str) -> str:
        count[0] += 1
        y = f"relu_{count[0]}"
        nodes.append(helper.make_node("Relu", [x], [y], name=y))
        return y

    const("mean", np.array(MEAN, np.float32).reshape(1, 3, 1, 1))
    const("std", np.array(STD, np.float32).reshape(1, 3, 1, 1))
    const("up_scales", np.array([1, 1, 2, 2], np.float32))
    nodes.append(helper.make_node("Sub", ["input", "mean"], ["sub"], name="sub"))
    nodes.append(helper.make_node("Div", ["sub", "std"], ["div"], name="div"))
    f0 = relu(conv("div", f.stem, "encoder.stem"))
    nodes.append(helper.make_node("MaxPool", [f0], ["pool"], name="pool", kernel_shape=[3, 3], strides=[2, 2], pads=[1, 1, 1, 1]))
    x = "pool"
    feats = [f0]
    for i, blocks in enumerate(f.layers):
        for k, b in enumerate(blocks):
            nm = f"encoder.layer{i + 1}.{k}"
            y = conv(relu(conv(x, b.c1, nm + ".conv1")), b.c2, nm + ".conv2")
            sc = conv(x, b.down, nm + ".downsample") if b.down is not None else x
            nodes.append(helper.make_node("Add", [y, sc], [nm + "_add"], name=nm + "_add"))
            x = relu(nm + "_add")
        feats.append(x)
    skips = [feats[3], feats[2], feats[1], feats[0], None]
    for j, (u, s) in enumerate(zip(f.ups, skips)):
        nm = f"decoder.block{j}"
        nodes.append(helper.make_node("Resize", [x, "", "up_scales"], [nm + "_up"], name=nm + "_up", mode="nearest",
                                      coordinate_transformation_mode="asymmetric", nearest_mode="floor"))
        x = nm + "_up"
        if s is not None:
            nodes.append(helper.make_node("Concat", [x, s], [nm + "_cat"], name=nm + "_cat", axis=1))
            x = nm + "_cat"
        x = relu(conv(relu(conv(x, u.c1, nm + ".conv1")), u.c2, nm + ".conv2"))
    conv(x, f.head, "head", out="output")
    inp = helper.make_tensor_value_info("input", TensorProto.FLOAT, ["batch_size", 3, WIN, WIN])
    outp = helper.make_tensor_value_info("output", TensorProto.FLOAT, ["batch_size", CLASSES, WIN, WIN])
    graph = helper.make_graph(casts + nodes, "segnet", [inp], [outp], inits)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], producer_name="piano2vision-h1")
    model.ir_version = 8
    onnx.checker.check_model(model)
    onnx.save(model, path)


def fp16_rounded(m: SegUnet, small: int = 1024) -> SegUnet:
    """The folded network with the weights the fp16 ONNX file holds (float16-rounded), for parity checks."""
    f = folded(m) if m.has_bn else SegUnet(m.enc, m.dec, bn=False).eval()
    if not m.has_bn:
        f.load_state_dict(m.state_dict())
    with torch.no_grad():
        for p in f.parameters():
            if p.numel() >= small:
                p.copy_(p.half().float())
    return f.eval()
