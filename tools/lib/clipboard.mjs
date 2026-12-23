// Tests that need the real clipboard borrow it: what the user had copied is put back afterwards.

/** Everything on the clipboard (text, formatted text, a picture). `app` is Playwright's Electron app. */
export const keepClipboard = app => app.evaluate(async ({ clipboard }) => {
  const out = [];
  for (const item of await clipboard.read().catch(() => [])) {
    const parts = {};
    for (const type of item.types) {
      const b = await item.getType(type).catch(() => null);
      if (b) parts[type] = Buffer.from(typeof b === 'string' ? b : await b.arrayBuffer()).toString('base64');
    }
    if (Object.keys(parts).length) out.push(parts);
  }
  return out;
}).catch(() => []);

export const putClipboardBack = (app, items) => app.evaluate(async ({ clipboard, ClipboardItem }, items) => {
  if (!items.length) return void clipboard.clear();
  await clipboard.write(items.map(parts => new ClipboardItem(Object.fromEntries(Object.entries(parts).map(([type, data]) => [type, new Blob([Buffer.from(data, 'base64')], { type })])))));
}, items).catch(() => {});
