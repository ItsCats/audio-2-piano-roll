/**
 * Builds files-dist/: the files-only site for Cloudflare Pages (docs/DEPLOYMENT.md, "Big files"). It holds a
 * copy of the AI models and instrument sounds, with their licenses, and nothing of the app. Needs no packages.
 * Cloudflare runs it on every push to main: build command `node scripts/files-site.mjs`, output `files-dist`.
 *
 * Small models without a checksum in the app (basic-pitch, crepe, barnet) stay on the main site.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'files-dist');
/** Cloudflare Pages, free plan */
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20000;

export const FOLDERS = ['models/c1', 'models/guitar', 'models/homr', 'models/omr', 'models/piano-specialist', 'models/piano-student', 'models/scnet', 'models/spleeter', 'samples'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of FOLDERS) cpSync(path.join(root, 'public', f), path.join(out, f), { recursive: true });

// Any site may read them (the app checks what it gets); models are asked for with ?v=<checksum>, so they can be
// kept for good. LICENSE and README keep Cloudflare's default (checked again each time).
writeFileSync(
  path.join(out, '_headers'),
  `/*
  Access-Control-Allow-Origin: *
  Cross-Origin-Resource-Policy: cross-origin
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex
/models/*.bin
  Cache-Control: public, max-age=31536000, immutable
/models/*.onnx
  Cache-Control: public, max-age=31536000, immutable
/samples/*
  Cache-Control: public, max-age=2592000, stale-while-revalidate=86400
`,
);
// without a 404 page, Pages answers a missing file with another page and status 200
writeFileSync(path.join(out, '404.html'), '<!doctype html><meta charset="utf-8"><title>Not found</title><p>File storage for <a href="https://piano2vision.com">piano2vision.com</a>. There is no such file here.</p>\n');
writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
const sizes = files.map((f) => statSync(f).size);
const big = files.filter((_, i) => sizes[i] > MAX_BYTES);
if (big.length || files.length > MAX_FILES) {
  console.error(`Too much for Cloudflare Pages: ${files.length} files, over 25 MB: ${big.join(', ') || 'none'}`);
  process.exit(1);
}
console.log(`files-dist: ${files.length} files, ${(sizes.reduce((a, b) => a + b, 0) / 1e6).toFixed(0)} MB`);
