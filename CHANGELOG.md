# Changelog

## 1.3.0

New:
- **Edit the PDF's own text.** More → Pages → Edit the PDF's text (Ctrl+Shift+E): click a line, type, press Enter. The PDF's own letters are used again, the rest of the page stays exactly as it was, and nothing is written before you save. Scans, Bangla, Arabic and other joined scripts can't be edited; Ink PDF says so.
- **Handwriting inside a note.** A drawing box in the note for pen or mouse: colours, widths, highlighter, eraser, paper. Scribbling over writing erases it, as on a PDF. Saved as an `.svg` picture next to the note, so Obsidian shows it.
- **A note beside the PDF.** Split view can show a note in the other half, to write while you read.
- **Easy tables.** Pick a size, Tab and Enter move between cells, columns line up while you type; add, delete and align rows and columns from the toolbar.
- **Word count** in the corner of a note, also for the selected text.
- **Merge and split notes.** Links to moved notes are updated.
- **Export a note as PDF** (A4, real text, pictures, headings as contents).
- **Icons and colours** for folders and notes in the list (they show in Ink PDF only).

Fixed:
- **Bangla and other joined scripts copy and search correctly** in PDFs that carry their real text, such as exported notes. Letters came out in the wrong order or were missing.

## 1.2.0

(Never published on its own: these changes go out in 1.3.0.)

New:
- **Notes, like Obsidian.** Open or create a notes folder from the start screen (or the Notes button). Notes are plain Markdown files, so Obsidian can open the same folder. File tree with folders, live preview editing, [[links]] with suggestions, linked mentions, tags, search across notes, quick switcher (Ctrl+O), reading view, checklists, pasted pictures, today's note, and links that open a PDF at a page. Renaming a note updates links to it. Notes save only when you press Ctrl+S or the Save button; leaving a note with changes asks first.
- **Notes formatting toolbar**, a small take on Obsidian's Editing Toolbar: headings, bold, italic, strikethrough, highlighter (with colours), text colour, text size, bulleted, numbered and check lists, quote, code, link, picture and clear formatting. A copied picture or screenshot pastes with Ctrl+V and is saved next to the note as `![[Pasted image …]]`, as in Obsidian. It writes Markdown (and the inline HTML Obsidian shows for colour and size), so notes look the same in Obsidian.
- **Split view lets you choose** what goes in the other half: this PDF or another open one. Pick it in the empty half, click its tab, or change it from the half's header.
- **Start screen** offers Open PDF, Create PDF, Open notes and Create notes, and lists recent notes folders.
- **Save web pages as notes.** A Chrome button (the `clipper` folder) saves the page you are reading, or the part you selected, as a Markdown note in the `clippings` folder of your notes. Ink PDF saves it quietly, even when it is closed. How to add it: `clipper/README.md`.
- Pictures that a note links from the web (https) show in Reading view.

Fixed:
- **Split view** is never greyed out any more. It has its own button in the title bar, and with no PDF open (or on an infinite canvas) it says why instead of doing nothing. Ctrl+\ also works on keyboards where Ctrl changes the key. Closing a tab closes its split view.

## 1.1.0

(Never published on its own: these changes go out in 1.3.0.)

New:
- **Reference preview on hover.** Point at a citation, figure or equation link to see where it goes, without leaving your page. View → Preview links on hover turns it off.
- **Searchable scans (OCR).** Scanned PDFs get their words added as invisible text, so Find, select, highlight and copy work, in other readers too. Offline, English. Ink PDF offers it when a scan opens.
- **Find your handwriting.** Find also searches what you wrote with the pen.
- **Circle to select.** Draw a loop around your notes with the pen and tap Select.
- **Audio notes.** Record while you write (Ctrl+Shift+R); click a stroke later to hear what was said at that moment. Recordings are saved inside the PDF.
- **Voice notes.** Pin a short spoken comment to a spot on a page (tool O).

Other:
- A shorter README with pictures; the full guide moved to `docs/GUIDE.md`.
- The installer is about 14 MB bigger: it carries the text-recognition engine and English data, so nothing is downloaded.

Earlier versions: see the GitHub releases.
