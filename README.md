<p align="center">
  <img src="docs/images/logo.webp" width="220" alt="Ink PDF logo: curved sheets of coloured glass with a line of ink across them">
</p>

<h1 align="center">Ink PDF</h1>

<p align="center">Read, mark and write on PDFs, and keep your notes beside them.</p>

<p align="center">
  <a href="../../releases/latest"><b>Download for Windows</b></a><br>
  Windows 10 and 11, 64-bit
</p>

<p align="center"><img src="docs/images/hero.webp" width="100%" alt="A paper open in Ink PDF, with highlights, handwriting on a map, a comment and the pages at the side"></p>

<h2 align="center">Read and mark</h2>

<p align="center"><img src="docs/images/highlight.webp" width="100%" alt="Highlight what matters: select some words and pick a colour, and click a highlight later to change or remove it"></p>

<p align="center"><img src="docs/images/comment.webp" width="100%" alt="Write it down, or say it: a comment and a voice note on a map, opened with one click"></p>

<p align="center">
  <img src="docs/images/edit.webp" width="49%" alt="Fix the PDF's own words: a line of the page being typed over">
  <img src="docs/images/reference.webp" width="49%" alt="See where a link goes: pointing at a citation shows the reference list">
</p>

<h2 align="center">Write by hand</h2>

<p align="center"><img src="docs/images/pen.webp" width="100%" alt="Write as you would on paper: handwriting on a chart, with the pen's colours, thickness and favourites"></p>

<p align="center">
  <img src="docs/images/circle.webp" width="49%" alt="Circle it to select it: a loop drawn around handwriting, with a Select button">
  <img src="docs/images/findhand.webp" width="49%" alt="Find your own handwriting: a search for maps marks the handwritten word">
</p>

<p align="center"><img src="docs/images/addpage.webp" width="100%" alt="Always room for one more page: lined pages full of writing, with an Add a page button under the last one"></p>

<p align="center">
  <img src="docs/images/math.webp" width="49%" alt="Equations and graphs: a formula and a sine curve on a page">
  <img src="docs/images/tools.webp" width="49%" alt="A full pencil case: stamps, shapes, a measured length, a ruler and a signature">
</p>

<p align="center"><img src="docs/images/canvas.webp" width="100%" alt="A page without edges: a river cross-section sketched on an infinite canvas"></p>

<h2 align="center">Study</h2>

<p align="center"><img src="docs/images/ocr.webp" width="100%" alt="Scans you can search: Find marks a word on a scanned report"></p>

<p align="center"><img src="docs/images/audio.webp" width="100%" alt="Hear the lecture again: a recording plays from the words that were written at that moment"></p>

<p align="center"><img src="docs/images/dark.webp" width="100%" alt="Two papers, side by side: tabs, split view and dark pages"></p>

<p align="center">
  <img src="docs/images/cover.webp" width="49%" alt="Test yourself: words on a page are covered, and one cover is being peeked at">
  <img src="docs/images/pages.webp" width="49%" alt="Pages in your order: the menu to insert, duplicate, move, turn and delete pages">
</p>

<h2 align="center">Notes, like Obsidian</h2>

<p align="center">Your notes are plain Markdown files in a folder, so Obsidian opens the same folder too.<br>They have [[links]], tags, checklists, a formatting toolbar and an outline.</p>

<p align="center"><img src="docs/images/notes.webp" width="100%" alt="Notes in Ink PDF: folders on the left, a note with links and checkboxes, and the notes that link to it on the right"></p>

<p align="center"><img src="docs/images/beside.webp" width="100%" alt="Read here, write there: a paper on the left and a note about it on the right"></p>

<p align="center"><img src="docs/images/notemath.webp" width="100%" alt="Equations and pictures in the note: a drawn formula, and a picture with a handle at its corner"></p>

<p align="center">
  <img src="docs/images/notehand.webp" width="49%" alt="Draw in a note: a box with a handwritten sketch and formula inside a typed note">
  <img src="docs/images/notetable.webp" width="49%" alt="Tables that stay tidy: the columns of a table line up while a cell is typed">
</p>

<p align="center">
  <img src="docs/images/notesearch.webp" width="49%" alt="Search every note: results with the word marked, and a box to jump to a note by name">
  <img src="docs/images/notelooks.webp" width="49%" alt="Icons and colours: folders with coloured icons, and the box to pick them">
</p>

<p align="center"><img src="docs/images/clip.webp" width="100%" alt="Keep web pages as notes: the Chrome button shows an article as a note, ready to save"></p>

<p align="center"><a href="clipper/README.md">How to add the Chrome button</a></p>

<p align="center">
  <img src="docs/images/notepdf.webp" width="49%" alt="Hand it in as a PDF: a note exported with its equation and picture">
  <img src="docs/images/start.webp" width="49%" alt="PDF or notes, from the start: the start screen with Open PDF, Create PDF, Open notes and Create notes">
</p>

## Good to know

- **Nothing is saved until you press Ctrl+S.** There is no autosave and there are no extra copies of your files.
- **Other readers show your marks.** They are saved as normal PDF annotations, so Edge and Acrobat show them too.
- **It works offline.** Reading scans and handwriting happens on your own computer.
- **There is more inside:** text boxes, a laser pointer, present mode, a zoom box for small writing, bookmarks, page numbers, smaller copies, and merging and splitting PDFs. Press **F1** in the app for all shortcuts, or read the [full guide](docs/GUIDE.md).

## Install

1. Download `Ink-PDF-Setup-1.3.0.exe` from [Releases](../../releases/latest) and run it.
2. If Windows SmartScreen warns, click **More info**, then **Run anyway**. The installer isn't signed.

## Build from source

Needs Node.js 22 or later.

```powershell
npm install
node node_modules/electron/install.js
npm start          # run it
npm run dist       # make release\Ink-PDF-Setup-<version>.exe
```

`npm test` runs the end-to-end tests. [CHANGELOG.md](CHANGELOG.md) lists what changed in each version.
