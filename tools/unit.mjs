// Fast checks of the main-process file helpers (no Electron needed).
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-unit-'));
const out = path.join(work, 'fileio.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'main', 'fileio.ts')], outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const { writeAtomic, saveErrorMessage } = await import(pathToFileURL(out).href);

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' });
const leftoverTmp = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'));

const target = path.join(work, 'doc.pdf');
fs.writeFileSync(target, 'old');

await writeAtomic(target, new TextEncoder().encode('new'));
check('save replaces the file', fs.readFileSync(target, 'utf8') === 'new');
check('no temporary file is left', leftoverTmp(work).length === 0);

let calls = 0;
const flaky = async (a, b) => {
  if (++calls <= 3) throw busy();
  await fs.promises.rename(a, b);
};
await writeAtomic(target, new TextEncoder().encode('newer'), flaky);
check('a rename blocked for a moment is retried', fs.readFileSync(target, 'utf8') === 'newer', `${calls} tries`);

let error = null;
try {
  await writeAtomic(target, new TextEncoder().encode('lost'), async () => { throw busy(); });
} catch (err) {
  error = err;
}
check('a file held by another program is not overwritten', error?.code === 'EBUSY' && fs.readFileSync(target, 'utf8') === 'newer');
check('the failed save leaves no temporary file', leftoverTmp(work).length === 0);
check('the error says the file is in use', /another program/.test(saveErrorMessage(error)));

// Clean copy: running text out of PDF lines (src/renderer/ui/cleanCopy.ts has no DOM needs).
const cc = path.join(work, 'cleanCopy.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'renderer', 'ui', 'cleanCopy.ts')], outfile: cc, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const { cleanText, quoteText } = await import(pathToFileURL(cc).href);
check('clean copy joins lines with spaces', cleanText('The quick brown\nfox jumps over\nthe lazy dog.') === 'The quick brown fox jumps over the lazy dog.');
check('clean copy joins a word cut by a hyphen at a line end', cleanText('a lot of informa-\ntion here') === 'a lot of information here');
check('clean copy keeps real hyphens before a capital or a number', cleanText('the Navier-\nStokes and COVID-\n19 cases') === 'the Navier-Stokes and COVID-19 cases', cleanText('the Navier-\nStokes and COVID-\n19 cases'));
check('clean copy keeps a paragraph break at an empty line', cleanText('First para ends.\n\nSecond   para\nstarts.') === 'First para ends.\n\nSecond para starts.');
check('a quote gets its page numbers', quoteText('as shown in\nthe figure', [12]) === '“as shown in the figure” (p. 12)' && quoteText('x', [13, 12, 13]) === '“x” (pp. 12–13)');

fs.rmSync(work, { recursive: true, force: true });
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
