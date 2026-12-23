// pdf.js reads text from the shapes on the page and ignores /ActualText, the real text a PDF can
// carry for a group of letters. Joined scripts need it: in Bangla the ি sign is drawn before its
// letter and ঞ্জ is one shape, so without it copied and searched text comes out in the wrong order
// or with letters missing. This adds it to the worker's text extraction, for those scripts only.
// Every place must be found exactly once, so a pdf.js update that moves them stops the build.
const EDITS = [
  ['    const twoLastChars = [" ", " "];\n', '    const inkSpans = [];\n    const twoLastChars = [" ", " "];\n'],
  [
    '        const glyphUnicode = glyph.unicode;\n        if (saveLastChar(glyphUnicode)) {',
    `        let glyphUnicode = glyph.unicode;
        const inkSpan = inkSpans.findLast(s => s);
        if (inkSpan) {
          glyphUnicode = inkSpan.used ? "" : inkSpan.text;
          inkSpan.used = true;
        }
        if (saveLastChar(glyphUnicode)) {`,
  ],
  [
    '          case OPS.beginMarkedContent:\n            flushTextContentItem();\n',
    '          case OPS.beginMarkedContent:\n            flushTextContentItem();\n            inkSpans.push(null);\n',
  ],
  [
    '          case OPS.beginMarkedContentProps:\n            flushTextContentItem();\n',
    `          case OPS.beginMarkedContentProps:
            flushTextContentItem();
            {
              const raw = args[1] instanceof Dict ? args[1].get("ActualText") : null;
              const text = typeof raw === "string" ? stringToPDFString(raw) : "";
              inkSpans.push(text.length <= 24 && /[\\u0900-\\u0DFF\\u0E00-\\u109F\\u1780-\\u17FF]/.test(text) ? { text, used: false } : null);
            }
`,
  ],
  [
    '          case OPS.endMarkedContent:\n            flushTextContentItem();\n',
    '          case OPS.endMarkedContent:\n            flushTextContentItem();\n            inkSpans.pop();\n',
  ],
];

export function withActualText(source) {
  let s = source.replaceAll('\r\n', '\n');
  for (const [from, to] of EDITS) {
    if (s.split(from).length !== 2) throw new Error(`pdf.js changed: this place was not found once in its worker:\n${from}`);
    s = s.replace(from, () => to);
  }
  return s;
}
