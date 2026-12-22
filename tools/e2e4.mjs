// End-to-end tests of web clips: the Chrome extension in clipper/ and how the app saves what it sends.
// The extension runs in the app's own Chromium here; on Windows CI it also runs in Google Chrome.
// Run with `npm test` (after e2e3.mjs) or on its own: `node tools/e2e4.mjs`.
import { _electron as electron, chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-output');
fs.mkdirSync(out, { recursive: true });
const shots = process.env.INK_SHOTS || out;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-e2e4-'));
const exe = createRequire(import.meta.url)('electron');
const main = path.join(root, 'dist', 'main.js');
const windowsCi = process.platform === 'win32' && !!process.env.CI;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const read = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const list = p => (fs.existsSync(p) ? fs.readdirSync(p).sort() : []);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await sleep(100);
  }
  return false;
};
const link = (name, text) => `inkpdf://clip?name=${encodeURIComponent(name)}&hash=${createHash('sha256').update(text).digest('hex')}`;

/** A settings folder whose recent notes folder is `vault`. */
function settings(name, vault) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  if (vault) fs.writeFileSync(path.join(dir, 'vaults.json'), JSON.stringify([{ path: vault, opened: Date.now() }]));
  return dir;
}
/** Starts Ink PDF the way Windows does for an inkpdf: link. Resolves with its exit code, or null if it was still running. */
const start = (userData, url, ms = 25000) => new Promise(resolve => {
  const p = spawn(exe, [...(process.platform === 'linux' && process.getuid() === 0 ? ['--no-sandbox'] : []), main, url], { env: { ...process.env, INK_PDF_USER_DATA: userData }, stdio: 'ignore' });
  const t = setTimeout(() => { p.kill(); resolve(null); }, ms);
  p.on('exit', code => { clearTimeout(t); resolve(code); });
});

const vault = path.join(work, 'Course notes');
fs.mkdirSync(vault, { recursive: true });
fs.writeFileSync(path.join(vault, 'Welcome.md'), '# Welcome\n');
const clippings = path.join(vault, 'clippings');

// ---------------------------------------------------------------- a web page to clip
const para = 'A flood map shows where water goes when a river leaves its banks, and how deep it gets there. ';
const png = fs.readFileSync(path.join(root, 'build', 'logo-40.png'));
const pageHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>How flood maps are made: a short guide | River Lab</title>
<meta property="og:title" content="How flood maps are made: a short guide"><meta name="author" content="Amina Rahman"><meta property="article:published_time" content="2026-11-03T08:00:00Z">
<style>body{font:17px/1.6 Georgia,serif;margin:0;color:#222}nav,footer{background:#eef;padding:14px 40px;font-family:sans-serif}article{max-width:680px;margin:30px auto}</style></head><body>
<nav><a href="/">Home</a> <a href="/shop">Shop now</a> <a href="/login">Log in</a></nav>
<article><h1>How flood maps are made: a short guide</h1><p class="byline">By Amina Rahman</p>
<p id="first">${para.repeat(3)}It starts with <a href="/data/levels">measured water levels</a>.</p>
<h2>What goes in</h2><ul><li>The shape of the ground</li><li>The flow in the river</li></ul><p>${para.repeat(4)}</p>
<figure><img src="/map.png" width="400" height="260" alt="Flood map of a river bend"><figcaption>A flood map of a river bend.</figcaption></figure>
<h2>The flow equation</h2><p>${para.repeat(2)}</p>
<p>The flow is <math xmlns="http://www.w3.org/1998/Math/MathML"><mi>Q</mi><mo>=</mo><mi>A</mi><mi>v</mi></math> in each part of the river.</p><p>${para.repeat(4)}</p></article>
<footer>Cookies and small print</footer></body></html>`;
const server = http.createServer((q, r) => {
  if (q.url === '/map.png') return r.setHeader('content-type', 'image/png').end(png);
  r.setHeader('content-type', 'text/html; charset=utf-8').end(q.url === '/empty' ? '<!doctype html><title>Empty</title>' : pageHtml);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- Ink PDF, open on a note with unsaved text
const userData = settings('userdata', vault);
const app = await electron.launch({ executablePath: exe, args: [main], env: { ...process.env, INK_PDF_USER_DATA: userData, ...(windowsCi ? { INK_PDF_CLIP_LINKS: '1' } : {}) } });
const w = await app.firstWindow();
const errors = [];
w.on('pageerror', e => errors.push(e.message));
w.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await app.evaluate(({ BrowserWindow }) => {
  const b = BrowserWindow.getAllWindows()[0];
  if (b.isMaximized()) b.unmaximize();
  b.setContentSize(1280, 820);
});
await w.setViewportSize({ width: 1280, height: 820 });
await w.waitForFunction(() => window.__app, null, { timeout: 20000 });
await w.waitForTimeout(500);
await w.locator('.recent-row[title$="Course notes"]').click();
await w.waitForSelector('.nv-row', { timeout: 10000 });

// ---------------------------------------------------------------- the extension, in the app's Chromium
// Electron has no toolbar buttons, so a click can't give the extension the page ("activeTab"): this copy may read
// the test site, and its popup is told which tab is open.
const ext = path.join(work, 'clipper');
fs.cpSync(path.join(root, 'clipper'), ext, { recursive: true });
const manifest = JSON.parse(read(path.join(ext, 'manifest.json')));
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] }));

const newWindow = async fn => { const [p] = await Promise.all([app.waitForEvent('window'), fn()]); await p.waitForLoadState(); return p; };
const page = await newWindow(() => app.evaluate(async ({ BrowserWindow, session }, a) => {
  const ses = session.fromPartition('persist:clip-test');
  global.clipExt = (await ses.extensions.loadExtension(a.ext)).id;
  global.clipLinks = [];
  const p = (global.clipPage = new BrowserWindow({ width: 1000, height: 700, webPreferences: { session: ses } }));
  p.webContents.on('will-navigate', (e, url) => { if (url.startsWith('inkpdf:')) { e.preventDefault(); global.clipLinks.push(url); } });
  void p.loadURL(a.url);
}, { ext, url: site + '/' }));

/** Opens the popup for the page, as a click on the button does. */
async function popup() {
  const p = await newWindow(() => app.evaluate(({ BrowserWindow, session }) => {
    const b = (global.clipPopup = new BrowserWindow({ width: 360, height: 400, useContentSize: true, frame: false, webPreferences: { session: session.fromPartition('persist:clip-test') } }));
    void b.loadURL(`chrome-extension://${global.clipExt}/popup.html`);
  }));
  const tab = await app.evaluate(() => global.clipPage.webContents.id);
  await p.addInitScript(id => { chrome.tabs.query = async () => [{ id }]; }, tab);
  await p.reload();
  p.setDefaultTimeout(8000);
  await p.waitForFunction(() => document.querySelector('#message').textContent !== 'Reading the page…' || !document.querySelector('#note').hidden);
  return p;
}
/** Presses Save, then hands the link to Ink PDF the way the system does: by starting it again with the link. */
async function send(p) {
  await app.evaluate(() => { global.clipLinks.length = 0; });
  await p.locator('#save').click();
  await waitFor(() => app.evaluate(() => global.clipLinks.length > 0));
  const url = await app.evaluate(() => global.clipLinks[0]);
  await app.evaluate(() => global.clipPopup.destroy());
  return { url, code: url ? await start(userData, url) : null };
}

let p = await popup();
const shown = { title: await p.locator('#title').inputValue(), about: await p.locator('#about').textContent(), text: await p.locator('#preview').textContent() };
check('the popup shows the page’s title, site and author', shown.title === 'How flood maps are made: a short guide' && shown.about === '127.0.0.1 · Amina Rahman', JSON.stringify([shown.title, shown.about]));
check('the preview has the article and not the menu or the footer', shown.text.includes('## What goes in') && shown.text.includes('- The shape of the ground') && !/Shop now|small print/.test(shown.text), shown.text.slice(0, 80));
await p.screenshot({ path: path.join(shots, 'clipper-popup.png') });

// Type into the open note, and clip before it is saved.
await w.locator('.nv-row', { hasText: 'Welcome' }).click();
await w.locator('.cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.type('half a thought');
const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const s1 = await send(p);
const file = path.join(clippings, 'How flood maps are made a short guide.md');
check('Save puts the page in clippings as a note named after it', await waitFor(() => fs.existsSync(file)) && s1.code === 0, `${s1.url?.slice(0, 80)} exit ${s1.code}`);
const note = read(file) ?? '';
const today = new Date();
const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
check('the note starts with title, source, author and dates', note.startsWith(`---\ntitle: "How flood maps are made: a short guide"\nsource: ${site}/\nauthor: Amina Rahman\npublished: 2026-11-03\nclipped: ${day}\n---\n\n`), JSON.stringify(note.slice(0, 200)));
check('links and pictures have full web addresses, and the equation is LaTeX', note.includes(`[measured water levels](${site}/data/levels)`) && note.includes(`![Flood map of a river bend](${site}/map.png)`) && /\$Q\s*=\s*A\s*v\$/.test(note), note.match(/\$[^$]*\$/)?.[0]);
check('the open note keeps the text typed just before', (await w.locator('.cm-content').textContent()).includes('half a thought'));
check('the new note shows in the file list, without opening', await waitFor(() => w.locator('.nv-row', { hasText: 'clippings' }).count()) && await w.locator('.nv-row.active', { hasText: 'Welcome' }).count() === 1);
check('no new window opens', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length) === before - 1);

p = await popup();
await send(p);
check('the same page again becomes a second note; the first is not touched', await waitFor(() => list(clippings).length === 2) && list(clippings).includes('How flood maps are made a short guide 1.md') && read(file) === note, JSON.stringify(list(clippings)));

await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('#first')); getSelection().removeAllRanges(); getSelection().addRange(r); });
p = await popup();
const where = await p.locator('#where').textContent();
await p.locator('#title').fill('Why: maps? <1> / water…');
await send(p);
const part = path.join(clippings, 'Why maps 1 water….md');
await waitFor(() => fs.existsSync(part));
const body = (read(part) ?? '').split('\n---\n')[1] ?? '';
check('with text selected, only that part is saved, under the name typed', /selection/.test(where) && body.includes(`[measured water levels](${site}/data/levels)`) && !body.includes('What goes in'), JSON.stringify([where, list(clippings)]));
await page.evaluate(() => getSelection().removeAllRanges());

await page.goto(site + '/empty');
p = await popup();
check('a page with no text says so and offers no Save', await p.locator('#save').isHidden() && /No text/.test(await p.locator('#message').textContent()), await p.locator('#message').textContent());
await app.evaluate(() => { global.clipPopup.destroy(); });

// ---------------------------------------------------------------- what the app refuses
const count = list(clippings).length;
const copy = t => app.evaluate(({ clipboard }, x) => clipboard.writeText(x), t);
// Problems show as notifications: catch them.
await app.evaluate(({ Notification }) => { global.said = []; Notification.prototype.show = function () { global.said.push(this.body); this.emit('close'); }; Notification.isSupported = () => true; });
await copy('my password');
await start(userData, link('Stolen', 'something else'));
const told = await waitFor(() => app.evaluate(() => global.said.length > 0));
check('a link that doesn’t match the clipboard saves nothing, and Ink PDF says so', told && list(clippings).length === count, JSON.stringify(await app.evaluate(() => global.said)));
await start(userData, 'inkpdf://clip?name=x');
await start(userData, 'inkpdf://open?file=x');
await copy('Up');
await start(userData, link('..\\..\\..\\Up/../con', 'Up'));
await waitFor(() => list(clippings).length > count);
check('a name can’t point outside clippings; other links do nothing', list(clippings).includes('Up .. con.md') && list(clippings).length === count + 1 && JSON.stringify(list(vault)) === '["Welcome.md","clippings"]', JSON.stringify([list(clippings), list(vault)]));
await copy('Windows\r\nline ends');
await start(userData, link('Line ends', 'Windows\nline ends'));
check('Windows line ends on the clipboard still match', await waitFor(() => read(path.join(clippings, 'Line ends.md')) === 'Windows\nline ends'));

// ---------------------------------------------------------------- Ink PDF closed (its own settings folder, so this is a first start)
const vault2 = path.join(work, 'Closed');
fs.mkdirSync(path.join(vault2, 'Clippings'), { recursive: true });
await copy('Saved while closed');
let code = await start(settings('closed', vault2), link('Quiet', 'Saved while closed'));
check('with Ink PDF closed, a clip is saved and the app closes again; “Clippings” is used as it is', code === 0 && read(path.join(vault2, 'Clippings', 'Quiet.md')) === 'Saved while closed' && list(vault2).length === 1, `exit ${code} ${JSON.stringify(list(vault2))}`);
code = await start(settings('none', null), link('Nowhere', 'Saved while closed'));
check('with no notes folder yet, nothing is saved and the app still closes', code === 0, `exit ${code}`);

// ---------------------------------------------------------------- Windows itself opens the link, and Google Chrome sends one
// Only on CI: it registers inkpdf: links for this test copy, which would take them away from an installed Ink PDF.
if (windowsCi) {
  await copy('Through Windows');
  await app.evaluate(({ shell }, u) => shell.openExternal(u), link('Registered', 'Through Windows'));
  check('Windows opens inkpdf: links with Ink PDF', await waitFor(() => read(path.join(clippings, 'Registered.md')) === 'Through Windows', 15000));
  await inChrome().catch(err => check('the extension works in Google Chrome', false, String(err?.message ?? err).slice(0, 400)));
  await app.evaluate(({ app: a }, m) => a.removeAsDefaultProtocolClient('inkpdf', process.execPath, [m]), main);
}

/** The real extension in the real Chrome, with the real button, keyboard and "Open Ink PDF?" question. */
async function inChrome() {
  const ps = script => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 30000 });
  const screen = name => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(out, name)}')`);
  const keys = k => ps(`(New-Object -ComObject WScript.Shell).SendKeys('${k}')`);
  const chrome = await chromium.launchPersistentContext(path.join(work, 'chrome'), {
    channel: 'chrome', headless: false, viewport: null, ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--window-position=40,40', '--window-size=1100,800'],
    env: { ...process.env, INK_PDF_USER_DATA: userData },
  });
  try {
    const cdp = await chrome.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'clipper') });
    check('Google Chrome loads the clipper folder', !!id, `Chrome ${chrome.browser().version()}`);
    const tab = chrome.pages()[0];
    await tab.goto(site + '/');
    await tab.bringToFront();
    const { targetInfo } = await (await chrome.newCDPSession(tab)).send('Target.getTargetInfo');
    await cdp.send('Extensions.triggerAction', { id, targetId: targetInfo.targetId });
    await sleep(2500);
    screen('chrome-popup.png');
    const n = list(clippings).length;
    keys('{ENTER}'); // Save has the focus
    await sleep(2500);
    screen('chrome-asks.png');
    keys('{TAB}{ENTER}');
    const ok = await waitFor(() => list(clippings).length > n, 10000);
    screen('chrome-after.png');
    check('a click on the button in Chrome, then Save, makes the note', ok, JSON.stringify(list(clippings)));
  } finally {
    await chrome.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- the saved note in the app
await w.locator('.nv-row.folder', { hasText: 'clippings' }).click();
await w.locator('.nv-row', { hasText: 'How flood maps are made a short guide' }).first().click();
await w.keyboard.press('Control+e');
await w.waitForTimeout(700);
await w.screenshot({ path: path.join(shots, 'clipper-note.png') });
check('the clipped note opens in reading view with its details', await w.locator('.nv-reading .md-props').count() === 1 && await w.locator('.nv-reading h2').count() === 2);
check('no errors in the app', errors.filter(e => !/map\.png|Content Security Policy/.test(e)).length === 0, errors.join(' | ').slice(0, 300));

fs.writeFileSync(path.join(out, 'e2e4-results.json'), JSON.stringify(results, null, 1));
server.closeAllConnections();
server.close();
await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
await sleep(500);
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
