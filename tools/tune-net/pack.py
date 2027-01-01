"""Packs train.py's network into src/lib/music/tuneNet.weights.ts (16-bit numbers, a scale per layer)."""
import base64
import json
import sys

import numpy as np

net = json.load(open(sys.argv[1]))
out = ["/** The tune finder's weights (tools/tune-net, trained on POP909, MIT): per layer its inputs, outputs, scale and 16-bit weights, row by row with the bias last. */", "export const TUNE_NET: Record<'first' | 'second', { n: number; m: number; scale: number; data: string }[]> = {"]
for k in ("first", "second"):
    out.append(f"  {k}: [")
    for layer in net[k]:
        a = np.array(layer, np.float64)
        s = float(np.abs(a).max() / 32767)
        q = np.round(a / s).astype("<i2")
        out.append(f"    {{ n: {a.shape[1] - 1}, m: {a.shape[0]}, scale: {s:.6g}, data: '{base64.b64encode(q.tobytes()).decode()}' }},")
    out.append("  ],")
out.append("};")
open(sys.argv[2], "w").write("\n".join(out) + "\n")
