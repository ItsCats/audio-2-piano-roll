# The tab reader's two networks

`public/models/guitar/tab-digits.onnx` reads the fret numbers of a tab shown in a video
(`src/lib/guitar/video/digits.ts`). It is our own small network (335,000 weights), trained **only on tabs we draw
ourselves**: no videos, no scraped tabs, nobody's recordings.

| File | What it does |
|---|---|
| `fonts.sh` | downloads the free fonts (SIL OFL / Apache, github.com/google/fonts) into `fonts/`; they are not kept here and are not in the model |
| `draw.py` | draws one practice tab: any of about 80 fonts, dark or light, 4 to 8 strings, 9 to 46 px between them, numbers with or without a gap in the line, boxes, circles, chords, muted x, parentheses, small slide-in numbers, bows, slides, bends, stems, bar lines, time signatures, TAB signs, string names, a playing line, a picture behind it; then blurs it, adds noise and JPEG artifacts and straightens it the way the site does |
| `data.py` | makes them in batches; `norm` is the same as `band` in `digits.ts` |
| `train.py` | trains (the shipped file: 14 rounds of 2,500 new tabs, then 12 more with more small and blurry ones, about 40 minutes each on 4 CPU cores, then 7 with typed tabs like 5h7p5) |
| `export.py` | writes the ONNX file (of either network) and checks it |
| `marks.py`, `marks_data.py`, `marks_train.py` | the same for the mark network, below |

```bash
bash fonts.sh
python data.py held 300 900000
python train.py 14 net.pt
python train.py 12 net2.pt net.pt 5000000
python train.py 7 net3.pt net2.pt 7000000
python export.py net3.pt ../../public/models/guitar/tab-digits.onnx
```

After replacing a file, put the first 8 digits of its sha256 into `MODEL` or `MARKS` in `src/lib/guitar/video/index.ts`
(`tests/unit/guitarVideoDigits.test.ts` checks it).

Input `strip` [bands, 1, 40, width]: one band per string, two string distances high (20 px between strings), the string in
the middle, each pixel less its surroundings and divided by the local strength. Output `numbers` [bands, 28, width / 4]:
nothing, frets 0 to 24, x (27 values before softmax), and "in parentheses".

## Marks

`public/models/guitar/tab-marks.onnx` (307,000 weights) finds how the notes are played (`src/lib/guitar/video/marks.ts`).
`marks.py` draws the practice tabs, again only our own drawings: bows over and under the strings, slide lines, bend curves
with their amounts, releases, vibrato waves, the letters H P S B R T over the tab or between the numbers, and around them what
means nothing here: names and titles, chord names, sheet music, P.M. lines, triplets, bar numbers.

```bash
python marks_data.py held 330 970000
python marks_train.py 16 m1.pt
python marks_train.py 10 m2.pt m1.pt 400000
python marks_train.py 12 m3.pt m2.pt 700000
python export.py m3.pt ../../public/models/guitar/tab-marks.onnx marks
```

Input `band` [bands, 1, 64, width]: four rows over the tab first, then one per string, 64 px high with the row in the middle
(the rows are 20 px apart), evened out like the strips above. Output `marks` [bands, 16, width / 4], before the sigmoid: bow,
slide up, slide down, bend, release, wave, h, p, s, b, r, t, full, half, more, quarter.
