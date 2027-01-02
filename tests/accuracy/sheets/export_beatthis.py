"""
"Beat This!" (CPJKU, MIT) small0 checkpoint -> public/models/beatthis/beatthis-small.int8.onnx (int8 matrix weights).

    python export_beatthis.py small0.ckpt OUT.onnx      (pip install beat-this onnx onnxruntime; torch on the CPU is enough)
"""
import os
import sys

import numpy as np
import onnxruntime as ort
import torch
from beat_this.inference import load_model
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.shape_inference import quant_pre_process


class Probabilities(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, mel):
        o = self.model(mel)
        return torch.stack([torch.sigmoid(o["beat"]), torch.sigmoid(o["downbeat"])], 1)


ckpt, out = sys.argv[1:3]
# (eval on the wrapper too: the exporter puts the model back into the mode it finds)
net = Probabilities(load_model(ckpt, torch.device("cpu"))).eval()
torch.onnx.export(
    net, (torch.rand(1, 1500, 128) * 5,), out + ".fp32", input_names=["mel"], output_names=["act"],
    dynamic_axes={"mel": {1: "frames"}, "act": {2: "frames"}}, opset_version=17, dynamo=False,
)  # fmt: skip
quant_pre_process(out + ".fp32", out + ".pre", skip_symbolic_shape=True)
quantize_dynamic(
    out + ".pre", out, op_types_to_quantize=["MatMul"], weight_type=QuantType.QInt8, per_channel=True, reduce_range=True,
    extra_options={"MatMulConstBOnly": True},
)  # fmt: skip
for f in (".fp32", ".pre"):
    os.remove(out + f)
session = ort.InferenceSession(out)
for frames in (1500, 700, 333):
    x = torch.rand(1, frames, 128) * 5
    with torch.inference_mode():
        want = net(x).numpy()
    print(frames, "frames, largest difference", np.abs(want - session.run(None, {"mel": x.numpy()})[0]).max())
