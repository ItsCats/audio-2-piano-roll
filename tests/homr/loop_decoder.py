"""
Turns the rewritten homr decoder (fast_decoder.py) into one that reads a whole staff in a single run:
an ONNX Loop does the greedy steps inside onnxruntime, so the website no longer copies the cross-
attention keys / values (about 42 MB) and the self-attention caches into and out of WebAssembly at
every step. It gives the same tokens as ort.ts decodeFast, step for step:

- keys / values: the fast decoder's own nodes, run on the whole context and again on context[:, :1]
  (homr's growing extra row; one DynamicQuantizeLinear per run as before), joined per head (rows
  0..len-1, then the extra row);
- score bias of the extra row: the float32 table written by the website code (bias_table.f32: index
  0 = -1e9, s = Math.log(s) rounded to float32), so it is the same number ort.ts used;
- next tokens: ArgMax over each head (the first of equal maxima, as ort.ts argmax); rhythm, pitch,
  lift, articulation and slur go back in, as before; BOS = rhythm 1, the rest 0;
- the loop stops after the step whose rhythm is the end token (eos input) or after max_steps.

Output `ids` [steps, 6] int64 in the order rhythm, pitch, lift, articulation, slur, position; the last
row is the end token's step when the loop stopped on it (ort.ts drops it).

usage: python loop_decoder.py DECODER.fast.onnx BIAS_TABLE.f32 OUT.onnx
"""

from __future__ import annotations

import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

TOKENS = ["rhythms", "pitchs", "lifts", "articulations", "slurs"]
OUTS = ["out_rhythms", "out_pitchs", "out_lifts", "out_articulations", "out_slurs", "out_positions"]
DEPTH = 8
SELF = [i for i in range(DEPTH * 4) if i % 4 < 2]


def needed(graph: onnx.GraphProto, outputs: list[str]) -> list[onnx.NodeProto]:
    prod = {o: n for n in graph.node for o in n.output}
    keep: set[int] = set()
    stack = list(outputs)
    while stack:
        n = prod.get(stack.pop())
        if n is None or id(n) in keep:
            continue
        keep.add(id(n))
        stack.extend(i for i in n.input if i)
    return [n for n in graph.node if id(n) in keep]


def main() -> None:
    src, table_path, dst = sys.argv[1:4]
    m = onnx.load(src)
    g = m.graph
    inits = {i.name: i for i in g.initializer}
    kv_out = [f"kv_{t}{j}" for j in range(DEPTH) for t in "kv"]
    kv_nodes = needed(g, kv_out)
    step_nodes = needed(g, OUTS + [f"cache_out{i}" for i in SELF])
    kv_ids = {id(n) for n in kv_nodes}
    assert not any(id(n) in kv_ids for n in step_nodes), "key/value and step nodes overlap"

    def uses(nodes: list[onnx.NodeProto]) -> set[str]:
        return {i for n in nodes for i in n.input if i}

    step_in = uses(step_nodes)
    kv_in = uses(kv_nodes)
    assert "context" not in step_in, "a step node reads the context"
    shared = (step_in & kv_in) & set(inits)
    big = [s for s in shared if np.prod(inits[s].dims) > 4096]
    assert not big, f"large initializers used by both parts: {big}"

    # ---- the loop body: one greedy step
    # initializers only the step reads live in the body (onnxruntime pre-packs them there); small shared ones stay outside
    body_inits = [inits[s] for s in sorted((step_in & set(inits)) - shared)]
    one = numpy_helper.from_array(np.array([1], np.int64), "b_shape1")
    one11 = numpy_helper.from_array(np.array([1, 1], np.int64), "b_shape11")
    one1111 = numpy_helper.from_array(np.array([1, 1, 1, 1], np.int64), "b_shape1111")
    body_nodes = [
        helper.make_node("Reshape", ["iter", "b_shape1"], ["cache_len"]),
        helper.make_node("Gather", ["bias_table", "iter"], ["b_bias_s"], axis=0),
        helper.make_node("Reshape", ["b_bias_s", "b_shape1111"], ["b_bias_one"]),
        helper.make_node("Concat", ["bias_zeros", "b_bias_one"], ["cross_bias"], axis=3),
        *step_nodes,
    ]
    ids = []
    for k, name in enumerate(OUTS):
        body_nodes.append(helper.make_node("ArgMax", [name], [f"b_am{k}"], axis=-1, keepdims=1, select_last_index=0))
        body_nodes.append(helper.make_node("Reshape", [f"b_am{k}", "b_shape1"], [f"b_id{k}"]))
        ids.append(f"b_id{k}")
        if k < len(TOKENS):
            body_nodes.append(helper.make_node("Reshape", [f"b_am{k}", "b_shape11"], [f"next_{TOKENS[k]}"]))
    body_nodes += [
        helper.make_node("Concat", ids, ["step_ids"], axis=0),
        helper.make_node("Reshape", ["b_id0", "b_shape1"], ["b_rhythm"]),
        helper.make_node("Equal", ["b_rhythm", "eos1"], ["b_end"]),
        helper.make_node("Not", ["b_end"], ["b_cont1"]),
        helper.make_node("Squeeze", ["b_cont1"], ["cond_out"]),
    ]
    tok_t = lambda n: helper.make_tensor_value_info(n, TensorProto.INT64, [1, 1])  # noqa: E731
    cache_t = lambda n, s: helper.make_tensor_value_info(n, TensorProto.FLOAT, [1, 8, s, 64])  # noqa: E731
    body = helper.make_graph(
        body_nodes,
        "greedy_step",
        [
            helper.make_tensor_value_info("iter", TensorProto.INT64, []),
            helper.make_tensor_value_info("cond_in", TensorProto.BOOL, []),
            *[tok_t(t) for t in TOKENS],
            *[cache_t(f"cache_in{i}", "seq_len") for i in SELF],
        ],
        [
            helper.make_tensor_value_info("cond_out", TensorProto.BOOL, []),
            *[tok_t(f"next_{t}") for t in TOKENS],
            *[cache_t(f"cache_out{i}", "seq_len_1") for i in SELF],
            helper.make_tensor_value_info("step_ids", TensorProto.INT64, [6]),
        ],
        [*body_inits, one, one11, one1111],
    )

    # ---- the outer graph: keys / values once, then the loop
    table = np.fromfile(table_path, dtype="<f4")
    assert table[0] < -1e8 and abs(table[1]) == 0 and abs(table[2] - np.log(2)) < 1e-6
    renamed = []
    for n in kv_nodes:
        c = onnx.NodeProto()
        c.CopyFrom(n)
        c.input[:] = ["ctx1" if i == "context" else (i if (not i or i in inits) else i + "__r1") for i in c.input]
        c.output[:] = [o + "__r1" if o else o for o in c.output]
        if c.name:
            c.name += "__r1"
        renamed.append(c)
    outer_nodes = [
        *kv_nodes,
        helper.make_node("Slice", ["context", "o_zero1", "o_one1", "o_one1"], ["ctx1"]),
        *renamed,
    ]
    for j in range(DEPTH):
        for t in "kv":
            outer_nodes.append(helper.make_node("Concat", [f"kv_{t}{j}", f"kv_{t}{j}__r1"], [f"cross_{t}{j}"], axis=2))
    outer_nodes += [
        helper.make_node("Shape", ["context"], ["o_shape"]),
        helper.make_node("Slice", ["o_shape", "o_one1", "o_two1"], ["o_len"]),
        helper.make_node("Concat", ["o_ones3", "o_len"], ["o_zshape"], axis=0),
        helper.make_node("ConstantOfShape", ["o_zshape"], ["bias_zeros"], value=numpy_helper.from_array(np.zeros(1, np.float32))),
        helper.make_node("Reshape", ["eos", "o_one1"], ["eos1"]),
        helper.make_node(
            "Loop",
            ["max_steps", "o_true", *[f"bos_{t}" for t in TOKENS], *["o_empty"] * len(SELF)],
            [*[f"final_{t}" for t in TOKENS], *[f"final_cache{i}" for i in SELF], "ids"],
            body=body,
        ),
    ]
    used_outer = uses(kv_nodes) & set(inits)
    outer_inits = [inits[s] for s in sorted(used_outer)]
    outer_inits += [
        numpy_helper.from_array(np.array([0], np.int64), "o_zero1"),
        numpy_helper.from_array(np.array([1], np.int64), "o_one1"),
        numpy_helper.from_array(np.array([2], np.int64), "o_two1"),
        numpy_helper.from_array(np.array([1, 1, 1], np.int64), "o_ones3"),
        numpy_helper.from_array(np.array(True), "o_true"),
        numpy_helper.from_array(np.zeros((1, 8, 0, 64), np.float32), "o_empty"),
        numpy_helper.from_array(table.astype(np.float32), "bias_table"),
        *[numpy_helper.from_array(np.array([[1 if t == "rhythms" else 0]], np.int64), f"bos_{t}") for t in TOKENS],
    ]
    graph = helper.make_graph(
        outer_nodes,
        "homr_decoder_loop",
        [
            helper.make_tensor_value_info("context", TensorProto.FLOAT, [1, "len", 512]),
            helper.make_tensor_value_info("max_steps", TensorProto.INT64, []),
            helper.make_tensor_value_info("eos", TensorProto.INT64, []),
        ],
        [helper.make_tensor_value_info("ids", TensorProto.INT64, ["steps", 6])],
        outer_inits,
    )
    out = helper.make_model(graph, opset_imports=list(m.opset_import), ir_version=m.ir_version)
    out.producer_name = "piano2vision loop_decoder.py"
    onnx.checker.check_model(out)
    onnx.save(out, dst)
    print("kv nodes", len(kv_nodes), "step nodes", len(step_nodes), "body initializers", len(body_inits), "outer initializers", len(outer_inits))


if __name__ == "__main__":
    main()
