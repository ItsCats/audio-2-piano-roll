/**
 * The OCR files (src/lib/omr/tempoOcr.ts) served from this site under /ocr/, copied from the npm
 * packages (nothing from a CDN, nothing committed): the tesseract.js worker, its WebAssembly core
 * (SIMD and plain builds, LSTM only) and the English model. Dev server: served straight from
 * node_modules; build: written to dist/ocr/.
 *
 * tesseract.js and tesseract.js-core: Apache-2.0. English model (tessdata, via @tesseract.js-data/eng): Apache-2.0.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

export const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'eng.traineddata.gz': 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.gz': 'application/octet-stream' };

export function ocrAssets(): Plugin {
  return {
    name: 'piano2vision-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/ocr\/([^/?#]+)/.exec(req.url ?? '');
        const rel = m && OCR_FILES[m[1]];
        if (!rel) return next();
        res.setHeader('Content-Type', TYPES[path.extname(m[1])] ?? 'application/octet-stream');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        fs.createReadStream(path.join(root, rel)).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, rel] of Object.entries(OCR_FILES)) {
        this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: fs.readFileSync(path.join(root, rel)) });
      }
    },
  };
}
