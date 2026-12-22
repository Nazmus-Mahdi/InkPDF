// Runs in the page when the popup opens (after vendor/defuddle.js), in the extension's own world:
// the page's scripts can't see it. Reads the page, changes nothing, sends nothing anywhere.
// The value of the last line goes back to the popup.
(() => {
  const url = location.href;

  /** The selected part as a document of its own, or null when nothing is selected. */
  function selection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return null;
    const doc = document.implementation.createHTMLDocument('');
    const box = doc.createElement('article');
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    for (const [tag, attr] of [['a', 'href'], ['img', 'src']]) {
      for (const e of box.querySelectorAll(`${tag}[${attr}]`)) {
        try { e.setAttribute(attr, new URL(e.getAttribute(attr), document.baseURI).href); } catch {}
      }
    }
    doc.body.append(box);
    return doc;
  }

  /** The reader picked these words, so nothing in them is judged to be a menu or an advert. */
  const keepAll = {
    contentSelector: 'article', removeExactSelectors: false, removePartialSelectors: false,
    removeHiddenElements: false, removeLowScoring: false, removeSmallImages: false, removeContentPatterns: false,
  };

  if (document.contentType === 'application/pdf') return { error: 'pdf' };
  try {
    // parse(), not parseAsync(): the second one may ask other websites for the text.
    const options = { url, markdown: true, useAsync: false };
    const page = new Defuddle(document, options).parse();
    const part = selection();
    return {
      title: page.title || document.title || location.hostname,
      author: page.author || '',
      published: page.published || '',
      url,
      selected: !!part,
      markdown: ((part ? new Defuddle(part, { ...options, ...keepAll }).parse() : page).content || '').trim(),
    };
  } catch (err) {
    return { error: String(err?.message ?? err) };
  }
})();
