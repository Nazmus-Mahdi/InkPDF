# Changelog

## 1.5.1

Fixed:
- In a narrow window, “Edited” covered the page number, the name of the file shrank to one letter, and the Pages button touched the page box. Now the dot stays, and the name goes when there is no room for it. Fit, rotate and split leave the title bar a little earlier (under 1040 px); they are in the zoom and More menus.

## 1.5.0

For those who leave Obsidian: the same notes, without setting anything up.

New in notes:
- **Your Obsidian vaults are listed** on the start screen, under the Notes button and at the bottom of the file list. They open where they are; nothing is copied, and Obsidian can go on using them.
- **Obsidian's settings are followed:** the folder for new notes and for pictures, daily notes (folder, name, template) and the templates folder. The first time, the notes open in Obsidian's tabs open here too.
- **Notes open in tabs.** A note with changes keeps its tab when you open another, so nothing is asked in between. Each tab has its own place and Undo. Ctrl+click or the middle button opens a new tab, Ctrl+T, Ctrl+W, Ctrl+Tab and Ctrl+Shift+T work as in a browser, and tabs can be dragged. They are there again next time.
- **Parts of PDFs show as pictures** (`![[paper.pdf#page=5&rect=…]]`, as the Obsidian plugin PDF++ writes them), with a link to the place. Links with `rect`, `search` and `annotation` open the right page.
- **Other files in the folder open:** code and text to read, sound and video to play, Word, Excel and the like in their own program.
- Underline (Ctrl+U), and Undo and Redo buttons in the toolbar.

New in PDFs:
- **A new laser:** a white-hot line with a soft glow and a tail that thins as it fades, also right on dark pages. **You set how long it stays** (0.5 to 10 seconds), how thick it is and its colour, in a small bar while the laser is on. “Wait until I stop drawing” keeps everything until you are done.

Fixed:
- An empty `tags:` line made the next property a tag.
- The outline showed `**` and `[[ ]]` of headings, and links to PDFs showed their numbers.
- Pictures made from a page (copying an area, printing, saving equations and graphs) could take seconds while the window was busy or behind others.
- A note's name that was still being typed could be lost when another note was opened.
- Words typed right under a quote made with Q became part of the quote.
- A comment picked in the notes list the moment the list opened didn't show its text.
- Read aloud ran a title into the line below it in PDFs made by Word or a browser, and stopped after initials (“A. Rahman”) and heading numbers.

## 1.4.0

(Never published on its own: these changes go out in 1.5.0.)

What was learned from Obsidian, Acrobat, GoodNotes, Drawboard PDF, Zotero, Excalidraw and others is in [docs/COMPARISON.md](docs/COMPARISON.md).

New in PDFs:
- **Add to a note (Q).** Selected words go to a note beside the PDF as a quote, with a link that jumps back to exactly those words. Also from a highlight's card, by right-click, and by dragging. **Put my highlights in a note** does it for all marks.
- **Underline (U) and strike through (X)** selected words, saved as standard PDF marks.
- **Dashed and dotted lines**, and arrows at both ends.
- **Things can be dragged to another page.** One Undo takes them back.
- **A double-click while reading** opens a text box, shape, picture, equation or graph to change it.
- **Test myself on my highlights:** they are covered until clicked. Nothing of it is saved.
- **Read aloud** with Windows' own voices, and **Auto-scroll**. Space pauses both, Esc ends them.
- **Add writing space** on the right of or below the pages. What you drew stays in place.
- **New papers:** Cornell notes, millimetre, music, isometric.
- **Search commands (Ctrl+Shift+P)**, also by the words other apps use.
- **Ctrl+Shift+T** opens the last closed tab again; the start screen brings back the PDFs of last time.

New in notes:
- **/** adds headings, lists, tables, boxes, equations, drawings, templates, dates and more.
- **Callouts, footnotes, %%comments%% and embedded notes** as in Obsidian: while writing, in the reading view and in exported PDFs.
- **Previews** of notes when the pointer rests on a link, and a **graph of notes**.
- **Templates** with `{{title}}`, `{{date}}` and `{{time}}`; one called Daily is used for today's note.
- **Pasted web pages and Word text keep their formatting.** Ctrl+Shift+V pastes the plain words.
- **Find unused pictures** moves pictures no note shows to the Recycle Bin.
- Ctrl+K (web link), Ctrl+H (replace), Ctrl+P (search commands); a sign like `*` typed over selected words goes around them.

Fixed:
- **A PDF opened from Explorer while notes were on screen opened behind them**, and nothing seemed to happen. Now it shows. A PDF dropped on a note is linked there; dropped beside it, it opens.
- Highlights lost their words in the notes list after their page was turned.
- Turning an empty line into a heading or list left the cursor in front of the mark.
- Tab in running text moved the whole line.
- Closing split view while it was loading logged an error.

## 1.3.1

(Never published on its own: these changes go out in 1.5.0.)

Fixed:
- **A highlight covers exactly the words you select.** In the middle of a line it could stop or start a letter off, and more on some PDFs. The same goes for selected text, covers and the marks of Find.
- The notes list shows highlighted words in full.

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
- **Click again to turn off.** A tool turns on with a click (or its key) and off with another; no Esc needed. Its options are behind the small arrow beside it, or a right-click or double-click. The same goes for Find, the menus and the notes toolbar, where a button is lit while it is on: a click on **B** in bold words takes the bold off.
- **Right-click while a tool is on:** copy, duplicate, lock, delete or reorder what is there, paste, or turn the tool off. The arrow keys move what is selected.
- **The highlighter button highlights selected words** straight away.
- The side panels in notes can be made wider or narrower.
- **Add a page** under the last page: one more with the same size and lines, without leaving the pen. It shows all the time in PDFs made in Ink PDF, and while annotating in others.
- **Page thumbnails show your writing**, highlights and pictures, and follow every change.
- **Equations in notes.** `$E = mc^2$` in a sentence and `$$…$$` on its own are drawn, in the editor, the reading view, tables and exported PDFs. The Σ button in the toolbar writes one for you.
- **Size a picture in a note** by dragging its corner; double-click the corner for full size.
- **A− and A+** change the size of a text box on a PDF. The pen's eraser end erases, on a PDF and in a note's drawing box.
- The page fits again when the window changes size (half a screen, sidebar open), unless you picked a zoom yourself.
- **Right-click menus.** On a page: add a comment or voice note there, copy or highlight the selected words, open or copy a link. In notes and text boxes: Cut, Copy, Paste.
- **Click a highlight** while reading to change its colour or remove it.
- ← and → turn the page while reading.
- Ink PDF starts sooner: its compiled code is kept between starts.

Fixed:
- **Comments open with one click**, while reading and with every tool, in a small card with Edit and Delete. Before, a click did nothing while reading, and with the Comment tool it added another one.
- **Voice notes play with one click**, also right after you add one (that click used to start a new recording). Another click pauses. Pages extracted to a new PDF, or added from another one, keep their voice notes.
- **Pictures show in a note as soon as you paste them**, instead of their file name. `![text](picture)`, linked pictures and pictures from the web show while editing too, and `|300` sets a width. Words copied from Word or Excel paste as words, not as a picture.
- **Selecting text reaches the end of the line.** Dragging past the last word, into the margin, lost the last letters, and so did the highlight.
- Dialogs use the same font as the rest of the app.
- **Ctrl+B and Ctrl+I in a note** broke the editor: what you typed afterwards was lost.
- **Undo right after opening a note** could bring in the text of the note before it.
- **Web links in notes** open in the browser; a click did nothing or said "Can't find". Addresses written out are links too.
- A click under a note's text, or beside it, goes on writing there. A click on an empty part of a page lets go of selected words.
- Undo still reaches your earlier writing after you add, move, copy or delete a page, or edit the PDF's text.
- Bold and colours over several lines, a colour together with a highlight, and Clear formatting on coloured words work.
- Comments made in Acrobat and other readers showed a broken picture instead of their icon.
- Clicking away from a text box started another one. A new blank PDF was called a scan. The options of Comment and Voice note were empty. Enter in a question closed it instead of answering.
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
