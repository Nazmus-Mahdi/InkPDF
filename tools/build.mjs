// Builds the app into dist/: main process, preload, renderer bundle and static assets.
// Usage: node tools/build.mjs [--dev]   (--dev: no minify, inline source maps)
import * as esbuild from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pdfText } from './lib/pdfText.mjs';
import { patchWorker } from './lib/pdfWorker.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const dist = path.join(root, 'dist');
const nm = path.join(root, 'node_modules');
const dev = process.argv.includes('--dev');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

function copy(src, dest, filter = () => true) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(src)) copy(path.join(src, f), path.join(dest, f), filter);
  } else if (filter(src)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

// Static renderer files
const r = path.join(root, 'src', 'renderer');
for (const f of ['index.html', 'print.html', 'mathjax-config.js']) copy(path.join(r, f), path.join(dist, f));
copy(path.join(root, 'build', 'icon.png'), path.join(dist, 'icon.png'));
copy(path.join(root, 'build', 'icon.ico'), path.join(dist, 'icon.ico'));
for (const n of [20, 25, 30, 35, 40]) copy(path.join(root, 'build', `logo-${n}.png`), path.join(dist, `logo-${n}.png`));

// pdf.js worker and data files
const pdfjs = path.join(nm, 'pdfjs-dist');
const worker = patchWorker(fs.readFileSync(path.join(pdfjs, 'build', 'pdf.worker.mjs'), 'utf8'));
fs.mkdirSync(path.join(dist, 'vendor', 'pdfjs'), { recursive: true });
fs.writeFileSync(path.join(dist, 'vendor', 'pdfjs', 'pdf.worker.min.mjs'), dev ? worker : (await esbuild.transform(worker, { minify: true, format: 'esm', target: 'chrome140', legalComments: 'none' })).code);
copy(path.join(pdfjs, 'web', 'images'), path.join(dist, 'vendor', 'pdfjs', 'images'), f => path.basename(f).startsWith('annotation-'));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (fs.existsSync(path.join(pdfjs, d))) copy(path.join(pdfjs, d), path.join(dist, 'vendor', 'pdfjs', d));
}

// MathJax (TeX input + SVG output) and its SVG font
const jsOnly = f => f.endsWith('.js') && !f.endsWith('.map');
copy(path.join(nm, 'mathjax', 'startup.js'), path.join(dist, 'vendor', 'mathjax', 'startup.js'));
copy(path.join(nm, 'mathjax', 'core.js'), path.join(dist, 'vendor', 'mathjax', 'core.js'));
copy(path.join(nm, 'mathjax', 'input'), path.join(dist, 'vendor', 'mathjax', 'input'), jsOnly);
copy(path.join(nm, 'mathjax', 'output'), path.join(dist, 'vendor', 'mathjax', 'output'), jsOnly);
const font = path.join(nm, '@mathjax', 'mathjax-newcm-font');
copy(path.join(font, 'svg.js'), path.join(dist, 'vendor', 'mathjax-fonts', 'mathjax-newcm-font', 'svg.js'));
copy(path.join(font, 'svg'), path.join(dist, 'vendor', 'mathjax-fonts', 'mathjax-newcm-font', 'svg'), jsOnly);

// Tesseract OCR (scanned pages, handwriting search): worker, the LSTM engine builds Tesseract picks
// from (plain, SIMD, relaxed SIMD) and English data (best_int, about 3 MB). All offline.
const tess = path.join(dist, 'vendor', 'tesseract');
copy(path.join(nm, 'tesseract.js', 'dist', 'worker.min.js'), path.join(tess, 'worker.min.js'));
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  copy(path.join(nm, 'tesseract.js-core', f), path.join(tess, 'core', f));
}
copy(path.join(nm, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), path.join(tess, 'lang', 'eng.traineddata.gz'));

const common = {
  bundle: true,
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  logLevel: 'warning',
  legalComments: 'none',
  define: { __DEV__: String(dev), __VERSION__: JSON.stringify(version) },
};

await Promise.all([
  esbuild.build({
    ...common,
    entryPoints: { main: path.join(root, 'src', 'main', 'main.ts'), preload: path.join(root, 'src', 'main', 'preload.ts') },
    outdir: dist,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  esbuild.build({
    ...common,
    entryPoints: { renderer: path.join(r, 'main.ts'), print: path.join(r, 'print.ts') },
    outdir: dist,
    platform: 'browser',
    format: 'esm',
    target: 'chrome140',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.gif': 'dataurl' },
    plugins: [pdfText],
    alias: { westures: path.join(r, 'stubs', 'westures.js') },
  }),
]);

// The app keeps the compiled scripts between starts (codeCache in main.ts), by address: a hash in the
// address makes a changed script a new one.
for (const [page, script] of [['index.html', 'renderer.js'], ['print.html', 'print.js']]) {
  const file = path.join(dist, page), html = fs.readFileSync(file, 'utf8');
  if (!html.includes(`src="${script}"`)) throw new Error(`${page} doesn't load ${script}`);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, script))).digest('hex').slice(0, 12);
  fs.writeFileSync(file, html.replace(`src="${script}"`, `src="${script}?v=${hash}"`));
}

const size = dir => fs.readdirSync(dir, { recursive: true }).reduce((s, f) => {
  const p = path.join(dir, f);
  return s + (fs.statSync(p).isFile() ? fs.statSync(p).size : 0);
}, 0);
console.log(`Built ${dev ? '(dev)' : ''} dist: ${(size(dist) / 1048576).toFixed(1)} MB`);
