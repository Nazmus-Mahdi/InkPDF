# Ink PDF: full guide

Everything Ink PDF does, and how. The short version with pictures is in the [README](../README.md).

- Reading looks like Edge: one slim title bar, pages, find, zoom, rotate, thumbnails and contents.
- Annotation tools sit in a floating rail on the right edge. It is hidden while you read. Move the pointer to the right edge to show it, or press **A** or click **Annotate**.
- Pen, highlighter and eraser also sit in the top bar, next to **Annotate**, for one-click access.
- **Ctrl+S** saves into the same PDF. The saved file is the only version: no backup copies are kept.
- Annotations are saved as standard PDF annotations, so Edge, Acrobat and other readers show them. Ink PDF can still edit them later.

## 1. Install

1. Download `Ink-PDF-Setup-1.5.1.exe` from the repository's **Releases** page, or build it (section 5).
2. Run it.
3. Windows SmartScreen may warn, because the installer is not signed. Click **More info**, then **Run anyway**.
4. Choose the install folder (the default is your user folder, so no admin rights are needed).
5. Start Ink PDF from the Start menu or the desktop shortcut.

### Make it the default for PDFs (optional)

1. Right-click any PDF, then **Open with → Choose another app**.
2. Pick **Ink PDF** and tick **Always use this app**.

PDFs you open in Edge from the web are not affected.

## 2. Use

| Task | How |
|---|---|
| Open a PDF | Ctrl+O, drag a file onto the window, or pick from Recent |
| Open where you left off | A PDF you open again goes to the page you were last on, and a toast says so (with **Go to page 1** if you want the start). Kept for your last 300 files, on this PC only |
| Several PDFs in one window | When a PDF is open, the next one opens in a new tab (Open, New PDF, drag and drop, or a PDF opened from Explorer). Click a tab or press Ctrl+Tab / Ctrl+Shift+Tab to switch. Ctrl+W or the × closes a tab and asks first if it has unsaved changes. Middle-click or right-click a tab for more. The tab bar shows only while two or more PDFs are open |
| Split view | The split button in the title bar, Ctrl+\ or More → View → Split view. The right half asks what to show: this PDF, another open PDF (or click its tab), or Open another PDF…. Its header changes it or closes it. Before 1.2 it always showed shows the same PDF again on the right, so a figure, a table or the references stay in view while you read on the left. Each side scrolls on its own. The right side shows your annotations and follows your changes, but you draw and edit on the left. Ctrl+\ again closes it |
| New PDF | **New PDF** on the start screen, More → New PDF, or Ctrl+Shift+N. Pick **Pages** (A4, Letter, A5, Legal; portrait or landscape; blank, lined, grid, dotted, Cornell notes, millimetre, music or isometric; up to 500 pages) or **Infinite canvas** (blank, dotted or grid) |
| Add or remove pages | More → Pages → Insert page… / Delete this page, or right-click a page in the sidebar. The new page matches the current page's size unless you pick another. A toast offers Undo |
| Add a page while writing | **Add a page** under the last page adds one more with the same size and background, and the pen stays on. In a PDF made in Ink PDF the button is always there; in other PDFs it shows while you annotate |
| Duplicate a page | More → Pages → Duplicate this page, or right-click a page in the sidebar → Duplicate page. The copy goes right after it, with its annotations. Handy for a filled-in template or a worksheet you want to try again. Links and form fields from the original are not copied. A toast offers Undo |
| Page numbers | More → Pages → Add page numbers…: 1, Page 1, Page 1 of 9 or 1 / 9, at the bottom centre, bottom right or top right. Start on a later page to skip a cover, and pick the first number. They are written onto the pages as real text, so they print and show in every reader; sideways pages get them upright. A toast offers Undo |
| Reorder pages | Open the sidebar and drag a page thumbnail to its new place (a blue line shows where it lands), or right-click it → Move page up / down. Annotations move with their page. A toast offers Undo |
| Turn one page | Right-click a page in the sidebar → Turn page right / Turn page left, for a scan with a sideways page. Only that page turns, in the file itself, and its annotations turn with it. (The rotate button turns the view of every page and is not saved.) A toast offers Undo |
| Find text | Ctrl+F, then Enter / Shift+Enter or F3 |
| Search commands | Ctrl+Shift+P, or More → Search commands. Type what you want to do and press Enter. Words from other apps work too ("merge", "sepia", "screenshot"). What you used last comes first |
| Add words to a note | Select text and press **Q**, or click the note button in the bar over it. The words go to a note beside the PDF as a quote with a link. A click on the link jumps back and shows exactly those words for a moment. The first time Ink PDF asks which note, and offers a new one named after the PDF; after that it remembers. You can also drag selected words into the note, or use the button on a highlight's card |
| All highlights in a note | More → Notes → **Put my highlights in a note…**, or **To a note…** in the Notes list. Highlights, underlined words, comments, text boxes and equations, each with a link back |
| Underline, strike through | Select text, then **U** or **X**, or the buttons in the bar. Click the words later to change the colour or remove the line. Saved as the PDF's own Underline and StrikeOut |
| Test yourself on your highlights | More → Notes → **Test myself on my highlights**. Every highlight is covered; click one to check yourself. **Cover all** starts again, Esc ends it. Screen only: nothing is saved |
| Read aloud | More → View → **Read aloud**, or right-click selected words → Read aloud from here. It uses the voices of Windows, offline, marks the sentence, and goes on to the next pages. Space pauses, Esc ends. Speed and voice are in the bar |
| Auto-scroll | More → View → **Auto-scroll**. − and + change the speed, Space pauses, Esc ends |
| Writing space | More → Pages → **Add writing space…**: room on the right of or below the pages (a third, a half or a whole page), blank, lined, grid or dotted, on all pages or one. What you drew stays in place. A toast offers Undo |
| Open closed tabs again | Ctrl+Shift+T, or right-click a tab. The start screen offers **Open the PDFs from last time** when several were open |
| Change something you added | Double-click a text box, shape, picture, equation or graph, also while reading |
| Move something to another page | With Select, drag it past the edge of the page and let go over the next one |
| Find your handwriting | Find also looks through what you wrote with the pen. The find bar shows **N in your writing**: click it to go to each match, marked with a yellow box (with no match in the printed text, Enter goes through them and the first one is shown at once). It reads your writing offline; only pages whose writing changed are read again. Neat printed letters read best; joined-up cursive is harder |
| Preview a reference | Hold the pointer on a link inside the PDF (a citation like [12], "Figure 3", an equation or section number) and a small window shows the place it points to, with a blue mark at the line. Click to go there as before. View → Preview links on hover turns it off |
| Make a scan searchable | When a scanned PDF opens, a message offers **Make searchable** (also More → Pages → Make scanned pages searchable). Ink PDF reads the words on every page without text and adds them as invisible text over the picture, so Find, selecting, highlighting and copying work, in other readers too after saving. Offline, English. A toast offers Undo |
| Cover words to test yourself | Select text, then click **Cover** (the first button in the bar over the selection). A solid strip hides the words, like tape over flash-card answers. While reading, click a cover to peek through it, and click again to cover the words again. Peeking is screen only: the file always saves the words covered. To remove a cover, select it in annotate mode and press Delete |
| Highlight text | Select text with the mouse. A small bar appears: click **Highlight**, or one of its colours. Or press **H** while the text is selected. Click a highlight while reading to change its colour or remove it. It is saved as a normal PDF highlight, so Edge, Acrobat and other readers show it |
| Right-click | On selected words: copy, copy without line breaks, copy as a quote, highlight. On a link: open it or copy its address. On a comment or voice note: open, edit or delete it. Anywhere else on a page: add a comment or voice note there, paste a copied picture, bookmark the page. While a tool is on: copy, duplicate, lock, reorder or delete the object there, or turn the tool off |
| Turn pages | ← and → go to the previous and next page while you read (when the page is wider than the window, they scroll) |
| Copy text cleanly | Select text: the bar over it also has **Copy as running text** (or Ctrl+Shift+C), which joins the PDF's lines into sentences and re-joins words cut by a hyphen at a line end, and **Copy as a quote**, which gives “the text” (p. 12) for your notes. Ctrl+C still copies the text exactly as the PDF has it |
| Zoom | Ctrl+wheel, Ctrl+= / Ctrl+-, Ctrl+0 to reset, or the zoom menu |
| Fit page / fit width | The ↕ / ↔ button (it shows what it will do next) |
| Hide my annotations | More → Notes → Hide my annotations shows the PDF as it was, without your ink, highlights and boxes, on screen only. Picking a tool, adding anything, or More → Notes → Show my annotations brings them back. Saving and printing are not changed |
| Rotate the page | The rotate button, or More → View |
| Reading focus | F, or More → View → Reading focus. Dims the page except one, three or five lines around the pointer, to keep your eyes on the line you read. Screen only; text under the band can still be selected |
| Full screen | F11, or More → View → Full screen |
| Ruler | R, or More → View → Ruler. Pen and highlighter strokes that start next to its top edge come out perfectly straight along it. Drag the ruler to move it; drag its round handle (or scroll over it) to turn it, with Shift for 15° steps |
| Dark pages | More → View → Page colour → **Dark pages** shows white paper as dark grey and black text as light, on screen only. Colours keep their hue. **Dark with a dark theme** does this only while the app theme is dark. Saved files and printing are not changed. Each PDF opens with normal pages |
| Warm paper | More → View → Page colour → **Warm paper** shows white paper as a soft cream, easier on the eyes for long reading. Black text stays black and your ink keeps its colours. Screen only: saving and printing are not affected |
| Default mode | Every PDF you open starts fresh: normal page colour, no ruler, reading focus or zoom box, annotations shown, and tool options (pen colour and size, eraser, shapes…) back to their defaults. Favourite pens, your stamps and signature, the theme and Recent files are kept |
| Window buttons | Minimize, maximize and close are at the top right. In full screen (F11) and Present (F5) Windows hides them, so Ink PDF shows its own there (Minimize, Exit full screen, Close); Esc also leaves full screen. More → **Exit** closes the app, asking about unsaved changes |
| Present | F5, or More → View → Present. Full screen, one whole page at a time on black. ← → / Page Up / Page Down / Space, the mouse wheel or a click move between pages; Home / End jump to the first / last page; B or W blanks the screen to black or white. P, H and E still draw on the page (Esc stops drawing). Esc or F5 stops and puts the view back |
| Go to page | Ctrl+G, or type in the page box |
| Back after a link | After you click a link or a contents entry (for example a citation that jumps to the references), a **Back to page N** button shows at the bottom left. Click it, press Alt+←, or use the mouse's back button to return to the same spot. Alt+→ goes forward again |
| Pages and contents | The sidebar button at the top left |
| Your own bookmarks | Ctrl+D bookmarks the page you are on (again removes it), or right-click a page thumbnail. They are listed at the top of **Contents**, marked on the thumbnails, and saved into the PDF's own bookmarks, so Edge and Acrobat show them too. Right-click one to rename or remove it |
| Audio notes | Ctrl+Shift+R, the record button on the tool rail, or More → Notes → Record audio notes. A bar at the top shows the time, a level meter, Pause and Stop. Everything you write while it records remembers the moment. Later, click a stroke while reading (or select it → **Play from here**) to hear the recording from just before you wrote it; ink written after that moment shows faded while it plays. More → Notes → Play the recording plays it from the start. Recordings (about 15 MB per hour) are saved inside the PDF |
| Voice notes | The Voice note tool (O): click a spot, speak, then **Stop and add**. A small microphone note is pinned there; click it to hear it, while reading or with any tool; click again to pause. Other readers show it as a file attachment they can play |
| Notes list | More → Notes → Notes list, or the **Notes** tab in the sidebar. It lists every annotation by page, with its type, colour and text (highlights show the words they cover). Click one to jump to it. **Export…** (also in the More menu) saves the list as a Markdown file |
| Search your notes | In the Notes list, type in **Search notes** to keep only the notes whose type, colour, text or page match every word, or pick a type (Highlights, Pen, Text, Shapes, Pictures and math). The count shows how many match |
| Start annotating | A or the **Annotate** button (shows the tool rail), or hover the right edge |
| Quick pen / highlighter / eraser | The three buttons in the top bar, or P / H / E. These draw without opening the side rail. Click the button (or press its key) again to stop drawing; Esc works too |
| Write small by hand (zoom box) | Z, or More → View → Zoom box. A strip opens at the bottom and a dashed box sits on the page. Write big in the strip and the ink lands small inside the box, with the pen or highlighter you picked. Writing near the strip's right end moves the box along; ↵ starts a new line under the first one, and it goes on to the next page at the bottom. Drag the blue dot to move the box; the magnifier buttons make the writing bigger or smaller. Z or × closes it. Not in infinite canvas documents |
| Turn a tool off | Click it again, or press its key again. Esc also works: it closes the tool's options first, then turns the tool off |
| Tool options | The small arrow beside a tool in the top bar, or the round button beside the active tool on the side rail. Right-click or double-click on any tool works too |
| Stamps | More → Add to page → Stamp, or the rail's picture button → Stamp. Pick Approved, Not approved, Draft, Final, Confidential, For comment, or Reviewed / Received with today's date. **Make a stamp…** makes your own (text, colour, date); the last five are kept in the menu. A stamp is a picture: move and resize it like one. Saved as a PDF stamp with its standard name, so other readers list it as Approved, Draft and so on |
| Save / save a copy | Ctrl+S / Ctrl+Shift+S |
| Save a smaller copy | More → Save a smaller copy…: big pictures are scaled down and stored as JPEG (**Balanced** about 200 dpi, **Smallest** about 130 dpi). Text, drawings and your notes stay sharp and editable; the open file is not changed |
| Print | Ctrl+P |
| Merge PDFs | More → Pages → Add pages from PDF…, pick one or more PDFs, then choose where the pages go (after this page, at the start or at the end). Their Ink PDF annotations stay editable. The files you pick are not changed. A toast offers Undo |
| Split a PDF | More → Pages → Extract pages…, type the pages (like 1-3, 5), then save them as one new PDF or one PDF per page. Annotations go with their pages. The open file is not changed, and a file that already exists in the folder is never replaced |
| Save pages as pictures | More → Pages → Save pages as pictures…: type the pages (like 1-3, 5, or all), pick **For the screen** (150 dpi) or **For printing** (300 dpi), and a folder. Each page becomes a PNG named after the file and page, for slides, reports or a chat. Highlighters keep the text under them readable. Switch off **Include my annotations** for the page alone. Files already there are kept |
| All shortcuts | F1 |

### Edit the PDF's own text

More → Pages → **Edit the PDF's text** (Ctrl+Shift+E). Every line you can change gets a thin frame.

1. Click a line, type, and press **Enter**. **Esc** drops the change. Clicking another line keeps the first one.
2. **Undo** in the bar (or Ctrl+Z) takes back the last change.
3. **Done** (or Esc) ends it. Nothing is written to the file until you save.

- One line at a time: words don't move to the next line. In a paragraph with straight edges the spaces are adjusted to fit; when a line gets too long, Ink PDF says so.
- PDFs often hold only the letters they use. If you type one that is missing, that word gets a similar font.
- It can't change scans (they are pictures), Bangla, Arabic and other joined scripts, text from top to bottom, or PDFs that don't say which letters they show. Ink PDF says so when you click such a line, and leaves it alone.

### Tools

| Tool | Key | Notes |
|---|---|---|
| Select | V | Lasso mode and snapping in its options |
| Pen | P | Pressure from pen input; colour and thickness. **Circle to select**: draw a loop around your notes and tap the **Select** button that appears, to move, recolour or delete them without changing tools (ignore it and the loop stays as ink; switch off in the pen options). **Hold to make shapes**: draw a line, rectangle, circle or triangle, then keep the pen still for a moment; it turns into a clean shape (switch off in the pen options). **Scribble to erase**: scrub back and forth over what you wrote and it is erased; the scribble is not kept, Undo brings the ink back, and a scribble on empty paper stays as ink (switch off in the pen options). **Favourites**: keys 1 to 9 pick a saved pen (colour and thickness); in the pen options, **+** saves the current pen and right-click removes one |
| Highlighter | H | Multiply blend, so text stays readable. Hold the pen still at the end of a stroke to straighten it |
| Eraser | E | Partial (cuts strokes) or whole-object |
| Shapes | S | Rectangle, ellipse, triangle, line, arrow, arrow at both ends; solid, dashed or dotted; optional fill. **Snap to corners** (on by default): ends jump to nearby corners and line ends; a blue ring shows the target |
| Text | T | Click to place a text box |
| Laser pointer | K | For presenting or teaching: a glowing dot, and a line of light that fades by itself. Nothing is added to the page. While it is on, a small bar has the colours and the time (0.5 to 10 seconds); its options also have the thickness and **Wait until I stop drawing**, which keeps everything until you are done. Your laser stays as you set it |
| Copy area as picture | C | Drag a box over a page: it goes to the clipboard as a sharp picture (220 dpi) with your annotations. Paste it in Word, OneNote, an email or a chat. Switch off **Include my annotations** for the page alone |
| Equation | Ctrl+E | LaTeX with live preview |
| Graph | Ctrl+Shift+G | Plots functions with math.js |
| Voice note | O | Click to record a spoken comment and pin it there. See Voice notes above |
| Comment | N | Click the page to pin a sticky note and type a comment (Ctrl+Enter saves). Click a comment to read it, while reading or with any tool; the card has Edit and Delete. Right-click a page → **Add a comment here…** works without picking the tool. Saved as standard PDF sticky notes, so Edge and Acrobat show them; listed in the Notes list |
| Measure | M | Lengths and areas on drawings, plans and maps. Drag for a distance; pick **Area** and click each corner (double-click, or click the first corner, to close it). Without a scale it measures the paper in mm. Set the scale in its options: **Type it…** (like 1 : 500, in m) or **From a line…** (drag over the scale bar and say how long it is). The scale is remembered for each file on this computer. Measurements save as stamps that show the value in other readers too |
| Image | rail button, Ctrl+V, or drop | The button offers **From file…** or **Paste from clipboard**. Ctrl+V pastes a copied picture or screenshot, even while reading |
| Signature | rail button or More → Add to page → Signature… | Draw your signature once (black or blue); it is kept on this computer only. After that, one click places it on the page; move and resize it like a picture. **Forget my signature** removes it |

Selected items show a small bar with Edit (equations and graphs), colour, duplicate, bring forward, send backward, lock and delete. Undo is Ctrl+Z and redo is Ctrl+Y.

Touch: one finger scrolls, pen and mouse draw. Space or the middle mouse button pans.

### Infinite canvas

- A canvas opens with the tools out. The wheel pans (Shift+wheel sideways), Ctrl+wheel zooms, Ctrl+0 fits the drawing. In reading mode (Esc), drag the empty canvas to move around.
- More → Background switches between blank, dotted and grid.
- Saving writes **one PDF page that fits the drawing plus a 24 pt margin**, with the same background. Other readers see that page. Ink PDF reopens the file as an editable canvas, at the same view.
- A new document has no file yet: the first Ctrl+S asks where to save (it starts in Documents).

## 2b. Notes (like Obsidian)

Notes live in a **notes folder** (Obsidian calls it a vault): a normal folder of Markdown (`.md`) files. Obsidian, VS Code or Notepad can open the same files.

| Task | How |
|---|---|
| Start | On the start screen, **Open notes** picks a folder (an Obsidian vault works), **Create notes** makes a new one with a Welcome note. Recent notes folders are listed there too. The **Notes** button in the title bar switches between your PDFs and your notes (Ctrl+Shift+O) |
| From Obsidian | Vaults you have in Obsidian are listed too, marked **Obsidian**. They open where they are: nothing is copied, and Obsidian can go on using them. Its settings for new notes, pictures, daily notes and templates are followed, and the first time the notes open in its tabs open here as well. Plugins don't run. Ink PDF doesn't sync: if a plugin synced the vault to Dropbox or OneDrive, open the vault's folder there, and the Dropbox or OneDrive app keeps it in sync |
| Change folder | The name at the bottom of the file list shows all your notes folders |
| Tabs | Every note can have its tab. A click in the list uses the tab you are in, unless its note has changes: then the other note gets a tab of its own. Ctrl+click or the middle mouse button always opens a new tab; so does **+** (Ctrl+T) for the next note. Ctrl+W closes, Ctrl+Shift+T opens the last closed one again, Ctrl+Tab goes on to the next. Drag tabs to order them. A dot marks a note that isn't saved |
| Parts of a PDF | `![[paper.pdf#page=5&rect=16,132,940,516]]` shows that part of page 5 as a picture with a link below; without `rect` it shows the page. The Obsidian plugin PDF++ writes these |
| Other files | Code and text files can be read, sound and video played. Word, Excel, PowerPoint and similar files have **Open**, which uses their own program |
| New note | Ctrl+N, or the first button above the file list. Type its name, press Enter, write |
| Saving | Like PDFs, a note is saved only when you press **Ctrl+S** or the Save button above the note. A note with changes shows **Not saved** and a dot in the file list. Opening another note, another notes folder or closing the window asks whether to save it first |
| Folders | New folder button; right-click a folder for **New note here**; drag notes and folders onto a folder to move them |
| Add anything | Type **/** at the start of a line or after a space, then a few letters: headings, lists, table, boxes, equation, picture, drawing, link, template, date, footnote, code. Enter adds it, Esc leaves the / |
| Boxes (callouts) | `> [!note] Title`, then lines that start with `>`. Kinds: note, tip, important, warning, question, example, success, danger and more, as in Obsidian. `> [!tip]-` starts folded in the reading view |
| Footnotes | `[^1]` in the text and `[^1]: words` at the end, or / → Footnote. Point at the number to read it, click it to go there |
| Comments for yourself | `%%text%%` shows pale while writing, and not at all in the reading view and in PDFs |
| A note inside a note | `![[Note]]` or `![[Note#Heading]]` on a line of its own shows that note there |
| Preview a link | Rest the pointer on a link to a note |
| Graph | The graph button above the file list, or the folder's menu. Drag to move, scroll to zoom, point at a note to see its neighbours, click to open it. **Only around this note** leaves out the rest |
| Templates | Notes in a folder called **Templates**. / → Template puts one in, with `{{title}}`, `{{date}}`, `{{time}}` or `{{date:DD MMMM YYYY}}` filled in. One called **Daily** is used for today's note |
| Paste from the web or Word | Headings, bold, links, lists, tables and code stay. Ctrl+Shift+V pastes the plain words |
| Unused pictures | The folder's menu (bottom left) → **Find unused pictures…**. You see them first; the ticked ones go to the Recycle Bin |
| Rename | Click the note's name at the top, or right-click → Rename (F2). Links to it in other notes are updated |
| Delete | Right-click → Delete (Del). It goes to the Recycle Bin |
| Links | Type `[[` and pick a note. `[[Note|other text]]` shows other text, `[[Note#Heading]]` goes to a heading. Click a link to open it; a link to a note that doesn't exist yet creates it |
| PDF pages | `[[paper.pdf#page=3]]` opens that PDF at page 3. While a PDF is open, Ctrl+Shift+L (or the link button) in a note adds a link to the page you are reading |
| Formatting toolbar | Above the note: heading level, undo and redo, bold (Ctrl+B), italic (Ctrl+I), underline (Ctrl+U), strikethrough, highlighter (Ctrl+Shift+H; the arrow beside it picks a colour), text colour, text size, bulleted / numbered / check lists, quote, code, link to a note, insert a picture, clear formatting. Colour and size are saved as small HTML tags that Obsidian shows too |
| Live preview | Headings, bold, lists, checkboxes, links and pictures look finished; the Markdown marks show on the line you are editing. Ctrl+E switches to reading view and back |
| Pictures | Paste or drop pictures into a note: they show at once, on a line of their own, and are saved next to the note as `![[name.png]]`. `![[name.png\|300]]` shows one 300 px wide. `![text](picture.png)` and pictures from the web (https) show too. With the cursor at a picture you see its text, to change or delete it |
| Size of a picture | Point at the picture and drag the round handle at its corner. The width is written into the note (`![[name.png\|300]]`), so Obsidian shows the same size. Double-click the handle for full size |
| Equations | `$E = mc^2$` in a sentence, `$$…$$` on its own (over several lines too). They are drawn in the editor, the reading view, tables and exported PDFs. The **Σ** button opens the equation window. Click an equation to change its TeX; one on its own shows the result below while you type |
| Tags | Write `#tag` (or `#topic/sub`) or put `tags:` in the note's front matter. The Tags list counts them; click one to find its notes |
| Search | Ctrl+Shift+F searches every note. All words must match; `"exact phrase"`, `tag:#exam` and `path:folder` narrow it down. Ctrl+F searches inside the open note |
| Find a note | Ctrl+O: type a few letters, Enter. If nothing matches, Enter creates it |
| Links panel | On the right: **Linked mentions** (notes that link here), outgoing links, unlinked mentions, the outline of headings and the note's tags |
| Handwriting | The brush in the toolbar (Ctrl+Shift+D) puts a drawing box in the note. Write with a pen, or with the mouse; pick a colour, width, highlighter, eraser and plain, lined or grid paper; scribble back and forth over writing to erase it, as on a PDF; drag the bottom edge to make it taller. **Done** closes the tools; writing on it again opens them. It is saved with the note (Ctrl+S) as a `Drawing ….svg` picture, so Obsidian shows it too |
| Tables | The **Table** button: pick the size. **Tab** goes to the next cell, **Enter** to the row below (a new one at the end), and the columns line up while you type. In a table, the button adds, deletes and aligns rows and columns. Typing `| A | B` and Tab starts a table too |
| Word count | At the bottom right of the note. With text selected it counts only that |
| Note beside a PDF | **Split view** in the PDF, then **A note…**. Or, in a note: More → **Show beside the PDF**. Ctrl+Shift+L adds a link to the page you are reading |
| Merge and split | In a note, More → **Merge into another note…** adds it to the end of the other one, and links to it follow. More → **Move this section to a new note…** (or the selected text) splits a long note and leaves a link |
| Icons and colours | Right-click a folder or note → **Icon and colour…**. They show only in Ink PDF (kept in the hidden `.ink-pdf.json` in the notes folder), not in Obsidian |
| Export as PDF | More → **Export as PDF…** makes an A4 PDF of the note as it looks in reading view, with real text, pictures and headings as contents, and offers to open it |
| Back and forward | Alt+← and Alt+→, or the arrows above the note |
| Save web pages | A Chrome button saves the page you are reading as a note in `clippings`, without opening Ink PDF's window. See [clipper/README.md](../clipper/README.md) |
| Today's note | The calendar button opens (or makes) a note named after today, like `2026-12-22` |

## 3. How saving works

1. Ctrl+S writes to a temporary file, then replaces the original in one step. A crash or full disk can't leave a half-written PDF.
2. No backups or older versions are kept: the last save is the file.
3. If the file is open in another program and locked, Ink PDF says so and offers **Save a copy**.
4. Closing with unsaved changes asks Save / Don't save / Cancel.

## 4. Limits

- Text boxes are saved as real text (PDF text-box comments), so other readers show them and can select, copy and edit the text. Other readers draw them in Helvetica, so lines can look a little narrower than in Ink PDF. Text that Helvetica can't show (for example Bangla, Greek or emoji) is drawn as a sharp picture inside the text box; the text itself is still there to copy.
- Equations, graphs and images are saved as image stamps. Other readers show them sharp (600 dpi; pictures keep their own resolution if it is lower) but cannot edit them.
- If you change an Ink PDF annotation in another app, Ink PDF restores its own copy the next time you save in Ink PDF.
- Password-protected PDFs open, but are saved without the password.
- Read aloud needs a Windows voice for the language: English is there, others can be added in Windows' settings.
- Text recognition (scans and handwriting) reads English only, and works best on clear print.
- Very large canvas drawings (over about 5 m a side) use the PDF UserUnit setting; a few old readers ignore it and show them smaller.

## 5. Build from source

Needs Node.js 22 or later.

```powershell
npm install
node node_modules/electron/install.js
npm run build
npm start
```

| Command | Does |
|---|---|
| `npm run typecheck` | TypeScript check |
| `npm test` | End-to-end tests of the real app (`tools/e2e.mjs`, 315 checks, then `tools/e2e2.mjs`, 51 checks for the 1.1 features and split view, then `tools/e2e3.mjs`, `e2e4.mjs` and `e2e5.mjs` for notes, web clips and the 1.3 features; it borrows the clipboard and restores your text) |
| `node tools/readme/capture.mjs`, then `node tools/readme/scenes.mjs`, then `python tools/readme/encode.py` | Makes the README pictures in `docs\images` from the real app, 4,000 px wide (600 dpi) |
| `npm run test:unit` | Quick checks of safe saving (no app window) |
| `npm run dist` | Builds `release\Ink-PDF-Setup-<version>.exe`. To publish a release, see [RELEASING.md](RELEASING.md) |
| `python tools/make-icons.py` | Rebuilds `build\icon.png`, `build\icon.ico` and the title-bar logos `build\logo-20..40.png` from `build\logo-4096.png` (needs Pillow) |
| `node tools/check-dpi.mjs <file.pdf>` | Shows the resolution of saved image stamps |

Test screenshots and saved sample files go to `test-output\`.

The tests also run on Linux under a virtual display (`xvfb-run -a npm test`); the Microsoft Edge screenshots are skipped there. GitHub runs typecheck, build and all tests on Windows for every pull request (`.github/workflows/test.yml`).
