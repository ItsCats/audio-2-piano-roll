/**
 * Checks the live copy of the big files (docs/DEPLOYMENT.md, "Big files") before the site uses it: every file is
 * there and identical to this checkout, any site may read it, models may be kept, a missing file is a real 404.
 *
 *   node scripts/check-files-site.mjs https://piano2vision-files.pages.dev
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.argv[2]?.replace(/\/+$/, '');
if (!base) {
  console.error('usage: node scripts/check-files-site.mjs https://<project>.pages.dev');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'files-dist');
execFileSync(process.execPath, [path.join(root, 'scripts/files-site.mjs')], { stdio: 'inherit' });
const sha = (b) => createHash('sha256').update(b).digest('hex');
const todo = ['models', 'samples'].flatMap((d) => readdirSync(path.join(out, d), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(out, path.join(e.parentPath, e.name))));
const total = todo.length;
const bad = [];
let bytes = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let f; (f = todo.pop()); ) {
      try {
        const res = await fetch(`${base}/${f}`, { headers: { Origin: 'https://piano2vision.com' } });
        const body = Buffer.from(await res.arrayBuffer());
        bytes += body.length;
        if (res.status !== 200) bad.push(`${f}: HTTP ${res.status}`);
        else if (sha(body) !== sha(readFileSync(path.join(out, f)))) bad.push(`${f}: different content`);
        else if (res.headers.get('access-control-allow-origin') !== '*') bad.push(`${f}: Access-Control-Allow-Origin is ${res.headers.get('access-control-allow-origin')}`);
        else if (/\.(bin|onnx)$/.test(f) && !/immutable/.test(res.headers.get('cache-control') ?? '')) bad.push(`${f}: Cache-Control is ${res.headers.get('cache-control')}`);
      } catch (e) {
        bad.push(`${f}: ${e.message}`);
      }
    }
  }),
);
const missing = await fetch(`${base}/models/no-such-file.bin`);
if (missing.status !== 404) bad.push(`a missing file answers ${missing.status}, not 404`);
console.log(`${total} files, ${(bytes / 1e6).toFixed(0)} MB checked, ${bad.length} problems`);
for (const b of bad.slice(0, 30)) console.log(`  ${b}`);
process.exit(bad.length ? 1 : 0);
