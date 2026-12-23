// pdf.js puts each line of a page in its text layer. This gives every line to `TextLayer.onLine`
// (src/renderer/pdf/textFit.ts), with the letter positions the worker sends, before it goes on the page.
const FROM = '    this.#layout(this.#layoutTextParams);\n    if (textDivProperties.hasText) {\n';

export const pdfText = {
  name: 'pdf-text',
  setup(build) {
    build.onLoad({ filter: /pdfjs-dist[\\/]build[\\/]pdf\.mjs$/ }, async ({ path }) => {
      const { readFile } = await import('node:fs/promises');
      const s = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
      if (s.split(FROM).length !== 2) throw new Error('pdf.js changed: the place where it lays out a line was not found once');
      return { contents: s.replace(FROM, () => FROM.replace('\n', '\n    TextLayer.onLine?.(textDiv, geom);\n')), loader: 'js' };
    });
  },
};
