# Spleeter 2-stem source-separation model (int8 ONNX): the "Fast" splitter

Piano2Vision runs these two nets in the browser (onnxruntime-web, WASM) for the import option "Splitter: Fast"
("Full song" with the band model): they split a song into the singing and everything else, about 10 times
faster than SCNet (`public/models/scnet/`) and with about a third of its memory (measured: 3–5 s instead of
34–51 s per minute of song with 3 WASM threads, 0.6–0.8 GB instead of 1.7–2.2 GB peak tab memory). The singing gives the
right-hand tune; the rest (drums included) is what the band model hears. Code: `src/lib/separation/`
(`spleeterDsp.ts`, `spleeter.worker.ts`). Measurements: `docs/TRANSCRIPTION.md`, "Fast split".

| | |
|---|---|
| Files | `vocals.int8.part1.bin` … `part3.bin` (26,238,864 bytes joined), `accompaniment.int8.part1.bin` … `part3.bin` (26,238,869 bytes joined) |
| SHA-256 (joined) | vocals `6e9721864c0c1a6d86eaae92de71637b2daeb3df769c9c536053b46be8dd10aa`; accompaniment `53a96a0d1520b45b8f3cc53262e3725defb686fc3a17490932f050721f4583f1` |
| Source | `vocals.int8.onnx` and `accompaniment.int8.onnx` from https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/sherpa-onnx-spleeter-2stems-int8.tar.bz2 (48,623,481 bytes, SHA-256 `c5dc8edfa08cc9a6d82670fcca15cfe671e446385e1a28c9da8c1816d238ea17`, downloaded 2026-12-08; release "source-separation-models" of k2-fsa/sherpa-onnx) |
| Model | Spleeter's pretrained `2stems` model by Deezer Research (https://github.com/deezer/spleeter; the ONNX metadata names `2stems.tar.gz` and https://github.com/deezer/spleeter) |
| ONNX export / int8 | the sherpa-onnx project (k2-fsa), dynamic int8 quantization with onnxruntime (`onnx.infer: onnxruntime.quant` in the metadata) |
| License | Spleeter: MIT, Copyright (c) 2019-present, Deezer SA. ONNX export: Apache-2.0 (sherpa-onnx). Both texts in [LICENSE](LICENSE) |
| Changes made here | none to the bytes: each file is split into pieces of at most 9.5 MB (Netlify recommends at most 10 MB per file), `split -b 9500000`; the app joins them and checks the SHA-256 above |

Graph (each net): input `x` [2, splits, 512, 1024] float32: magnitudes of the STFT of 44.1 kHz stereo (channel, split
of 512 frames, frame, frequency bin), periodic Hann window of 4096 samples, hop 1024, frames placed as Spleeter does
(4096 zeros before the song), bins 0–1023 (0–11 kHz); output `y`, same shape: that stem's estimated magnitude. The
app runs one split (11.9 s) at a time with 64 frames (1.5 s) of overlap between splits, makes Spleeter's soft mask
v² / (v² + a²) from the two nets (zero above 11 kHz, as Spleeter's 2-stem model does), and resynthesises the vocals
straight at 22.05 kHz; the accompaniment is the mix minus the vocals. The STFT, masks and iSTFT run in JavaScript
(`spleeterDsp.ts`; checked against a NumPy + onnxruntime reference to > 100 dB on a 30 s excerpt). One split per run
matters for these int8 nets: their activations are quantized per batch, so batching several splits changes the result.

## License of the pretrained model

Spleeter's README states the MIT license for the code. For the pretrained models, the Spleeter paper (Journal of
Open Source Software, 2020) says:

> Spleeter (Hennequin, Khlif, Voituret, & Moussallam, 2019) source code and pre-trained models are available on
> github and distributed under a MIT license.

and, on the training data:

> The models were trained on Deezer's internal datasets (noteworthily the Bean dataset that was used in (Prétet et
> al., 2019)) […] The models compete with the state-of-the-art on the standard musdb18 dataset (Rafii et al., 2017)
> while it was not trained, validated or optimized in any way with musdb18 data.

## Citation

```bibtex
@article{spleeter2020,
  doi       = {10.21105/joss.02154},
  url       = {https://doi.org/10.21105/joss.02154},
  year      = {2020},
  publisher = {The Open Journal},
  volume    = {5},
  number    = {50},
  pages     = {2154},
  author    = {Romain Hennequin and Anis Khlif and Felix Voituret and Manuel Moussallam},
  title     = {Spleeter: a fast and efficient music source separation tool with pre-trained models},
  journal   = {Journal of Open Source Software},
  note      = {Deezer Research}
}
```
