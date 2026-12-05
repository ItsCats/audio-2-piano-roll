"""
Rewrites homr's decoder ONNX so a staff's cross-attention keys and values are computed once instead of
being passed in and out (and re-joined) at every decoder step.

homr's export feeds the whole encoder context at step 0 and then context[:, :1] at every later step;
each step projects that one row and appends it to the cross-attention cache, so after step s the cache
holds the 1280 context rows plus s identical copies of one extra row (the projection of context[:, :1]
on its own; dynamic quantization makes it differ slightly from row 0). Attention over s identical keys
equals attention over one copy with log(s) added to its score, so the rewritten graph takes the
1281 rows once per staff (inputs cross_k<j>/cross_v<j>, [1, 8, 1281, 64]) and a score bias
(cross_bias, [1, 1, 1, 1281]: 0 for the context rows, log(s) for the extra row, -1e9 at step 0).

One graph serves both uses (onnxruntime only runs the nodes the requested outputs need):
- fetch kv_k<j>/kv_v<j> to project a context ([1, N, 512]) into keys and values, once with the whole
  context and once with context[:, :1];
- fetch out_* and cache_out<i> (self-attention caches only) to run a decoder step.
The unused 'attention' output (its own attention maps over the growing cache) is dropped.

usage: python fast_decoder.py DECODER.onnx OUT.onnx
"""

from __future__ import annotations

import sys

import onnx
from onnx import TensorProto, helper


def main() -> None:
    src, dst = sys.argv[1], sys.argv[2]
    m = onnx.load(src)
    g = m.graph
    prod = {o: n for n in g.node for o in n.output}

    def reaches_context(t: str, seen: set[str]) -> bool:
        if t == "context":
            return True
        n = prod.get(t)
        if n is None or n.name in seen:
            return False
        seen.add(n.name)
        return any(reaches_context(i, seen) for i in n.input if i)

    cross = [n for n in g.node if n.op_type == "MultiHeadAttention" and reaches_context(n.input[1], set())]
    assert len(cross) == 8, len(cross)
    dropped_caches: set[str] = set()
    new_nodes = []
    shape = helper.make_tensor("fast_kv_shape", TensorProto.INT64, [4], [1, -1, 8, 64])
    g.initializer.append(shape)
    for j, n in enumerate(cross):
        q_in, k_in, v_in, past_k, past_v = n.input[0], n.input[1], n.input[2], n.input[6], n.input[7]
        dropped_caches |= {past_k, past_v, n.output[1], n.output[2]}
        for kind, t in (("k", k_in), ("v", v_in)):
            r = f"fast_{kind}{j}_bsnh"
            new_nodes.append(helper.make_node("Reshape", [t, "fast_kv_shape"], [r], name=f"fast_reshape_{kind}{j}"))
            new_nodes.append(helper.make_node("Transpose", [r], [f"kv_{kind}{j}"], name=f"fast_transpose_{kind}{j}", perm=[0, 2, 1, 3]))
        del n.input[:]
        n.input.extend([q_in, f"cross_k{j}", f"cross_v{j}", "", "", "cross_bias"])
        out0 = n.output[0]
        del n.output[:]
        n.output.append(out0)
    g.node.extend(new_nodes)

    keep_inputs = [i for i in g.input if i.name not in dropped_caches]
    del g.input[:]
    g.input.extend(keep_inputs)
    for j in range(8):
        for kind in "kv":
            g.input.append(helper.make_tensor_value_info(f"cross_{kind}{j}", TensorProto.FLOAT, [1, 8, "cross_len", 64]))
    g.input.append(helper.make_tensor_value_info("cross_bias", TensorProto.FLOAT, [1, 1, 1, "cross_len"]))

    keep_outputs = [o for o in g.output if o.name not in dropped_caches and o.name != "attention"]
    del g.output[:]
    g.output.extend(keep_outputs)
    for j in range(8):
        for kind in "kv":
            g.output.append(helper.make_tensor_value_info(f"kv_{kind}{j}", TensorProto.FLOAT, [1, 8, "ctx_len", 64]))

    # drop the nodes no output needs any more (the attention maps)
    needed = {o.name for o in g.output}
    prod = {o: n for n in g.node for o in n.output}
    live: set[int] = set()
    stack = list(needed)
    while stack:
        t = stack.pop()
        n = prod.get(t)
        if n is None or id(n) in live:
            continue
        live.add(id(n))
        stack.extend(i for i in n.input if i)
        for a in n.attribute:  # names a subgraph (the If branches) reads from the outer graph
            if a.type == onnx.AttributeProto.GRAPH:
                stack.extend(i for sn in a.g.node for i in sn.input if i)
    nodes = [n for n in g.node if id(n) in live]
    print("nodes", len(g.node), "->", len(nodes))
    del g.node[:]
    g.node.extend(nodes)
    used = {i for n in g.node for i in n.input}
    inits = [t for t in g.initializer if t.name in used]
    del g.initializer[:]
    g.initializer.extend(inits)
    del g.value_info[:]
    onnx.checker.check_model(m)
    onnx.save(m, dst)
    print("inputs", [i.name for i in g.input])
    print("outputs", [o.name for o in g.output])


if __name__ == "__main__":
    main()
