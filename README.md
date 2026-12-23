<p align="center">
  <img src="build/icon.png" width="112" alt="Ink PDF logo">
</p>

<h1 align="center">Ink PDF</h1>

<p align="center">A clean PDF reader for Windows, with smart tools only when you want them.</p>

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows</b></a> &nbsp;·&nbsp; Windows 10 and 11, 64-bit &nbsp;·&nbsp; <a href="docs/GUIDE.md">Full guide</a>
</p>

<p align="center"><img src="docs/images/hero.png" alt="A paper open in Ink PDF with highlights and handwritten notes" width="860"></p>

## New in 1.3

| | |
|:---:|:---:|
| <img src="docs/images/edit-text.png" alt="A line of a PDF being changed in place" width="420"><br>**Edit the PDF's own text:** click a line and type | <img src="docs/images/note-handwriting.png" alt="A handwritten formula inside a typed note" width="420"><br>**Handwriting inside a note** |
| <img src="docs/images/note-beside-pdf.png" alt="A paper on the left and a note on the right" width="420"><br>**A note beside the PDF** | <img src="docs/images/note-table.png" alt="A table in a note with the row and column menu" width="420"><br>**Easy tables** |
| <img src="docs/images/note-icons.png" alt="Folders with coloured icons and the icon picker" width="420"><br>**Icons and colours for folders** | <img src="docs/images/note-pdf.png" alt="A note exported as a PDF" width="420"><br>**Export a note as PDF** |

Also: a word count for notes, and merging or splitting notes.

## Notes, like Obsidian

Start Ink PDF and pick **Open notes** or **Create notes**. Your notes are plain Markdown files in a folder, so Obsidian opens the same folder too.

<p align="center"><img src="docs/images/notes.png" alt="Notes mode: a file tree of notes, a note with links and checkboxes, and the notes that link to it" width="860"></p>

| | |
|:---:|:---:|
| <img src="docs/images/start-screen.png" alt="Start screen with Open PDF, Create PDF, Open notes and Create notes" width="420"><br>**PDF or notes, from the start** | <img src="docs/images/notes-search.png" alt="Search results for a tag across all notes" width="420"><br>**Search all notes, and tags** |

A formatting toolbar (headings, bold, highlighter, colours, text size, lists, pictures), [[links]] between notes, linked mentions, tags, checklists, pictures, an outline, Ctrl+O to jump to any note, and links that open a PDF at a page (`[[paper.pdf#page=3]]`). Notes are saved when you press Ctrl+S, like PDFs.

A **Chrome button** saves web pages into your notes: [how to add it](clipper/README.md).

## Find, listen and select

| | |
|:---:|:---:|
| <img src="docs/images/reference-preview.png" alt="Pointing at a citation shows the reference" width="420"><br>**Hover a citation to see it** | <img src="docs/images/ocr-search.png" alt="Find highlights words on a scanned page" width="420"><br>**Search scanned PDFs** (offline OCR) |
| <img src="docs/images/handwriting-search.png" alt="Find marks a handwritten word" width="420"><br>**Find your handwriting** | <img src="docs/images/circle-to-select.png" alt="A loop drawn around handwriting with a Select button" width="420"><br>**Circle to select** with the pen |
| <img src="docs/images/audio-playing.png" alt="A recording plays from a handwritten note" width="420"><br>**Audio notes:** tap your ink, hear the lecture | <img src="docs/images/voice-note.png" alt="A voice note pinned on the page" width="420"><br>**Voice notes** on the page |

## Also in Ink PDF

| | |
|:---:|:---:|
| <img src="docs/images/math.png" alt="An equation and a graph on a page" width="420"><br>**Equations and graphs** | <img src="docs/images/notes-list.png" alt="The notes list in the sidebar" width="420"><br>**Notes list** you can search and export |
| <img src="docs/images/dark-split.png" alt="Dark pages with two tabs and split view" width="420"><br>**Tabs, split view, dark pages** | <img src="docs/images/canvas.png" alt="A sketch on an infinite grid canvas" width="420"><br>**Infinite canvas** |
| <img src="docs/images/stamps.png" alt="Approved and Reviewed stamps" width="420"><br>**Stamps and your signature** | <img src="docs/images/ocr-offer.png" alt="A message offering to make a scan searchable" width="420"><br>**Scans are spotted for you** |

Plus: shapes, text boxes, comments, ruler, zoom box for small writing, laser pointer, present mode, measure, merge and split, page numbers, bookmarks, and pictures of pages. Notes are saved as normal PDF annotations, so Edge and Acrobat show them too. Press **F1** in the app for all shortcuts.

## Install

1. Download `Ink-PDF-Setup-1.3.0.exe` from [Releases](../../releases/latest) and run it.
2. If Windows SmartScreen warns, click **More info → Run anyway** (the installer isn't signed).

## Build from source

Needs Node.js 22 or later.

```powershell
npm install
node node_modules/electron/install.js
npm start          # run it
npm run dist       # make release\Ink-PDF-Setup-<version>.exe
```

`npm test` runs the end-to-end tests. See the [full guide](docs/GUIDE.md) for every feature and command, and [CHANGELOG.md](CHANGELOG.md) for what changed.
