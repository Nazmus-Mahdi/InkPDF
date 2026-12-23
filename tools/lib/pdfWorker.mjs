// pdf.js reads text from the shapes on the page and ignores /ActualText, the real text a PDF can
// carry for a group of letters. Joined scripts need it: in Bangla the ি sign is drawn before its
// letter and ঞ্জ is one shape, so without it copied and searched text comes out in the wrong order
// or with letters missing. This adds it to the worker's text extraction, for those scripts only.
// It also sends where every letter of a line starts (`starts`), which pdf.js works out and throws away:
// see src/renderer/pdf/textFit.ts.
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
  // Where each letter starts and ends along its line: index in `str`, start, end.
  ['      textContentItem.initialized = true;\n      return textContentItem;\n', '      textContentItem.initialized = true;\n      textContentItem.inkAt = [];\n      return textContentItem;\n'],
  [
    '          textChunk.str.push(glyphUnicode);\n',
    `          textChunk.str.push(glyphUnicode);
          if (!font.vertical) {
            const { totalWidth, width, textAdvanceScale } = textChunk;
            textChunk.inkAt.push(textChunk.str.length - 1, totalWidth + (width - scaledDim) * textAdvanceScale, totalWidth + width * textAdvanceScale);
          }
`,
  ],
  [
    '    function runBidiTransform(textChunk) {\n',
    `    function inkStarts(textChunk, text, line) {
      const { str, inkAt, vertical, totalWidth } = textChunk;
      if (vertical || line.dir !== "ltr" || line.str !== text || text.length < 2) {
        return undefined;
      }
      const starts = new Float32Array(text.length + 1), sign = totalWidth < 0 ? -1 : 1;
      let n = 0, end = 0, k = 0;
      for (let i = 0; i < str.length; i++) {
        let from = end;
        if (inkAt[k] === i) {
          from = inkAt[k + 1] * sign;
          end = inkAt[k + 2] * sign;
          k += 3;
        }
        // One shape can stand for several letters (fi): they share it. A space has none: it starts where the word ends.
        for (let j = 0, l = str[i].length; j < l; j++) {
          starts[n++] = from + (end - from) * j / l;
        }
      }
      starts[n] = end;
      return n === text.length ? starts : undefined;
    }
    function runBidiTransform(textChunk) {
`,
  ],
  ['        dir: bidiResult.dir,\n        width: Math.abs(textChunk.totalWidth),\n', '        dir: bidiResult.dir,\n        starts: inkStarts(textChunk, text, bidiResult),\n        width: Math.abs(textChunk.totalWidth),\n'],
];

export function patchWorker(source) {
  let s = source.replaceAll('\r\n', '\n');
  for (const [from, to] of EDITS) {
    if (s.split(from).length !== 2) throw new Error(`pdf.js changed: this place was not found once in its worker:\n${from}`);
    s = s.replace(from, () => to);
  }
  return s;
}
