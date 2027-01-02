"""Downloads the recordings and scores of pieces.json into WORK/audio and WORK/score. usage: python fetch.py WORK [ids...]"""
import io
import json
import os
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor

work, only = sys.argv[1], set(sys.argv[2:])
here = os.path.dirname(os.path.abspath(__file__))
pieces = [p for p in json.load(open(os.path.join(here, "pieces.json"))) if not only or p["id"] in only]
for d in ("audio", "score"):
    os.makedirs(os.path.join(work, d), exist_ok=True)


def get(url: str) -> bytes | None:
    r = subprocess.run(["curl", "-sSL", "-m", "120", "--fail", url], capture_output=True)
    return r.stdout if r.returncode == 0 and r.stdout else None


def one(p: dict) -> str:
    def save(name: str, data: bytes | None) -> bool:
        if data:
            with open(os.path.join(work, name), "wb") as f:
                f.write(data)
        return bool(data)

    ok = save(f"audio/{p['id']}.mp3", get(p["audio"])) and save(f"score/{p['id']}.mid", get(p["score"] + ".mid"))
    ly = get(p["score"] + ".ly")
    if not ly and (z := get(p["score"] + "-lys.zip")):
        with zipfile.ZipFile(io.BytesIO(z)) as f:
            ly = b"\n".join(f.read(n) for n in f.namelist() if n.endswith((".ly", ".ily")))
    return f"{p['id']}: {'ok' if ok and save(f'score/' + p['id'] + '.ly', ly) else 'MISSING'}"


with ThreadPoolExecutor(6) as pool:
    for line in pool.map(one, pieces):
        print(line)
