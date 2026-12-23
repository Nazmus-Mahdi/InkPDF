<p align="center">
  <img src="docs/images/logo.webp" width="220" alt="Ink PDF logo: curved sheets of coloured glass with a line of ink across them">
</p>

<h1 align="center">Ink PDF</h1>

<p align="center"><b>A free PDF reader, annotator and editor for Windows, with handwriting and Markdown notes.</b></p>

<p align="center">It plays back the lecture from your handwriting, finds words you wrote by hand,<br>and opens your Obsidian notes beside the page.</p>

<p align="center">
  <a href="../../releases/latest"><b>Download for Windows</b></a><br>
  Windows 10 and 11, 64-bit
</p>

<p align="center"><img src="docs/images/hero.webp" width="100%" alt="A paper and a note side by side in Ink PDF. A line of ink runs from a link in the note to the words it came from, marked on the page"></p>

<p align="center"><img src="docs/images/audio.webp" width="100%" alt="Click a word, hear that moment: handwriting made during a lecture, with the sound playing from the word that was clicked"></p>

<p align="center"><img src="docs/images/gestures.webp" width="100%" alt="Your pen knows what you mean: rough shapes turn perfect when the pen is held still, a scribble erases a word, and a circle selects a formula"></p>

<p align="center"><img src="docs/images/findhand.webp" width="100%" alt="Ctrl+F reads your handwriting: a search for water has found the word on a page of handwritten notes"></p>

<p align="center"><img src="docs/images/quote.webp" width="100%" alt="Every quote knows its way back: a line of ink from the link beside a quote to the same words in the PDF"></p>

<p align="center"><img src="docs/images/edit.webp" width="100%" alt="Retype the PDF itself: the title Mapping monsoon floods on a delta river now says spring floods, in the same font"></p>

<p align="center"><img src="docs/images/laser.webp" width="100%" alt="Point with light: a glowing red laser line around the peak of a chart on a dark page, with the bar for its colour and time"></p>

<p align="center">
  <img src="docs/images/ocr.webp" width="49%" alt="Search a scan: the word embankment marked wherever it stands on a scanned report">
  <img src="docs/images/readaloud.webp" width="49%" alt="Let it read to you: the title of a paper is marked while it is read aloud">
</p>

<p align="center"><img src="docs/images/quiz.webp" width="100%" alt="Your highlights quiz you: highlighted words in a text are covered, and one was clicked to check it"></p>

<p align="center"><img src="docs/images/canvas.webp" width="100%" alt="A page without edges: a river cross-section, a formula and a picture on an infinite canvas"></p>

<p align="center">
  <img src="docs/images/zoombox.webp" width="49%" alt="Write big, and it lands small: words written in a large strip appear small under a paragraph">
  <img src="docs/images/notehand.webp" width="49%" alt="Handwriting in a note: a box with a sketch and a formula between typed lines">
</p>

<h2 align="center">Leave Obsidian, keep your notes</h2>

<p align="center">Your notes stay plain Markdown files in their folder.<br>Links, tags, callouts, templates and daily notes work as you know them.</p>

<p align="center"><img src="docs/images/vaults.webp" width="100%" alt="Your Obsidian vaults, already here: the list of vaults, and one of them open with several notes in tabs"></p>

<p align="center"><img src="docs/images/graph.webp" width="100%" alt="See how your thoughts connect: a graph of notes with lines for the links between them"></p>

<p align="center"><img src="docs/images/clip.webp" width="100%" alt="Keep a web page as a note: the Chrome button shows an article as a note, ready to save"></p>

<p align="center"><a href="clipper/README.md">How to add the Chrome button</a></p>

## What people use it for

Ink PDF is made for students, teachers and researchers who read papers, write by hand and keep notes.

| You want | What Ink PDF has |
|---|---|
| A PDF reader for Windows instead of Adobe Acrobat | Tabs, split view, dark pages, highlights, comments, and forms to fill in |
| Something like GoodNotes or Drawboard PDF for a Windows laptop or tablet | Pen pressure, lined, grid and dotted paper, shapes that turn neat, and search in your handwriting |
| One app for PDFs and Obsidian notes | Your vault opens as it is, with the note beside the PDF and links back to the exact words |
| To record a lecture while you take notes | The sound is linked to what you write |
| To search or copy from a scanned PDF | OCR for English, on your own computer |
| To change a PDF | Edit its text, move, turn, add and delete pages, and join or split files |
| To study from a PDF | Your highlights become a quiz, and pages can be read aloud |

## Good to know

- **It's free.** There is no account and no ads.

- **The everyday tools are here too:** highlights, pens, shapes, text, pictures, comments, voice notes, stamps, a signature, a ruler, equations, tabs, split view, dark pages, and joining or splitting PDFs. The [full guide](docs/GUIDE.md) has all of them.
- **Nothing is saved until you press Ctrl+S.** There is no autosave and there are no extra copies of your files.
- **Other readers show your marks.** They are saved as normal PDF annotations, so Edge and Acrobat show them too.
- **It works offline.** Reading scans and handwriting happens on your own computer.
- **You don't have to know where things are.** **Ctrl+Shift+P** finds every command by typing, and **F1** shows all shortcuts.

## Install

1. Download `Ink-PDF-Setup-1.5.1.exe` from [Releases](../../releases/latest) and run it.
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
