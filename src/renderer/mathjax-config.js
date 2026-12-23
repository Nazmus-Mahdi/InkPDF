// MathJax configuration. Must load before vendor/mathjax/startup.js.
// Only the TeX input and SVG output components are loaded (no menu, no speech
// worker). Everything is served from the extension; nothing comes from a CDN.
window.MathJax = {
  loader: {
    load: ['input/tex', 'output/svg'],
    paths: {
      mathjax: './vendor/mathjax',
      fonts: './vendor/mathjax-fonts',
    },
  },
  // An equation in a line of a note stays in one piece.
  svg: { fontCache: 'local', linebreaks: { inline: false } },
  startup: { typeset: false },
};
