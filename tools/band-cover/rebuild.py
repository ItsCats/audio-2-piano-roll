# Rebuild a band-cover ONNX from fp16 safetensors, using the shipped file as the graph template:
#   python rebuild.py TEMPLATE.onnx WEIGHTS.safetensors OUT.onnx
# Then make the test's answers anew (golden.py) and run tests/unit/coverParity.test.ts.
import sys, numpy as np, onnx
from onnx import numpy_helper as nh
from safetensors.numpy import load_file
tpl, st, out = sys.argv[1:4]
m = onnx.load(tpl); W = {k: v.astype(np.float32) for k, v in load_file(st).items()}
g = m.graph
by_out = {o: n for n in g.node for o in n.output}
cons = {}
for n in g.node:
    for x in n.input: cons.setdefault(x, []).append(n)
def real_consumer(name):
    # follow a Cast of an fp16 initializer to the op that uses it
    n = cons[name][0]
    if n.op_type == 'Cast': return cons[n.output[0]][0], n.output[0]
    return n, name
EPS = 0.01  # pmodel.ConvBlock: BatchNorm2d(cout, 0.01) sets eps, not momentum
def fold(conv, bn):
    s = W[bn + '.weight'] / np.sqrt(W[bn + '.running_var'] + EPS)
    return W[conv + '.weight'] * s[:, None, None, None], W[bn + '.bias'] - W[bn + '.running_mean'] * s
def gates(x):  # torch r,z,n -> onnx z,r,h along axis 0
    h = x.shape[0] // 3
    return np.concatenate([x[h:2*h], x[:h], x[2*h:]], 0)
new = {}
for init in g.initializer:
    name = init.name
    if name in W: new[name] = W[name]; continue
    if name.startswith('stft_'): continue
    node, used = real_consumer(name)
    nm = node.name
    if node.op_type == 'Conv':
        blk = nm.split('/')[1]; c = nm.split('/')[2]          # blocks.k / convN
        wgt, b = fold(f'{blk}.{c}', f'{blk}.bn{c[-1]}')
        new[name] = wgt if list(node.input).index(used) == 1 else b
    elif node.op_type == 'GRU':
        mod = nm.split('/')[1]; idx = list(node.input).index(used)
        sfx = ['_l0', '_l0_reverse']
        if idx == 1: new[name] = np.stack([gates(W[f'{mod}.weight_ih{s}']) for s in sfx])
        elif idx == 2: new[name] = np.stack([gates(W[f'{mod}.weight_hh{s}']) for s in sfx])
        elif idx == 3: new[name] = np.stack([np.concatenate([gates(W[f'{mod}.bias_ih{s}']), gates(W[f'{mod}.bias_hh{s}'])]) for s in sfx])
        else: raise SystemExit(f'GRU input {idx}?')
    elif node.op_type == 'MatMul':
        mod = nm.split('/')[1]
        new[name] = W[f'{mod}.weight'].T
    else: raise SystemExit(f'unmapped {name} {node.op_type} {nm}')
report = []
for init in g.initializer:
    if init.name not in new: continue
    old = nh.to_array(init); a = new[init.name]
    assert a.shape == old.shape, (init.name, a.shape, old.shape)
    a = a.astype(old.dtype)
    r = np.corrcoef(old.astype(np.float64).ravel(), a.astype(np.float64).ravel())[0, 1] if old.size > 2 else float('nan')
    report.append((init.name, str(old.dtype), old.shape, round(float(r), 4)))
    init.CopyFrom(nh.from_array(a, init.name))
for x in report: print(*x)
onnx.checker.check_model(m); onnx.save(m, out)
