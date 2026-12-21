# Ink PDF — notes for Claude

Windows PDF reader (Electron) with annotation tools in a hover rail. See README.md for user-facing features.

## Commands

| Command | Use |
|---|---|
| `npm install` then `node node_modules/electron/install.js` | Setup (npm may block Electron's postinstall) |
| `npm run typecheck` | Must be clean before finishing |
| `npm run build` | esbuild bundle to `dist/` |
| `npm test` | Real-app end-to-end tests: `tools/e2e.mjs` (314 checks), then `tools/e2e2.mjs` (features added in 1.1; `node tools/e2e2.mjs refs` runs one section). Run after every change |
| `npm run test:unit` | Fast checks of `src/main/fileio.ts` (atomic save) |
| `npm run dist` | NSIS installer to `release/` |
| `node tools/check-dpi.mjs <file.pdf>` | Prints resolution of saved image stamps |

On Linux, run the e2e test as `xvfb-run -a npm test` (Edge screenshots are skipped). CI: `.github/workflows/test.yml` on windows-latest.

## Layout

- `src/main/main.ts` — window, `app://bundle/` protocol, file IO, recent files, print, single instance. `fileio.ts` — atomic save: temp file + rename, retried while Windows holds the file; never overwrites in place. `preload.ts` exposes `window.ink`.
- Save a smaller copy (`pdf/compress.ts`): the saved bytes are compressed, but objects used by Ink PDF's own annotations (their appearances) are skipped, so stamps stay sharp and `/InkPDFData` is untouched. Images ≥ 60 KB in DeviceRGB/Gray/ICC(1 or 3), 8-bit, Flate or DCT, without masks/Decode/predictors are redrawn on an OffscreenCanvas and stored as JPEG if that is 20% smaller. Keeps `useObjectStreams:false`.
- `src/renderer/app.ts` — shell UI, menus, shortcuts, open/save flow. The logo is the owner's own picture: `build/logo-4096.png` is the master (transparent, upscaled from their ~2048 px image); `python tools/make-icons.py` makes `build/icon.png` (512), `build/icon.ico` (17 sizes, 16 to 256, every size Windows uses at 100–200% scale so the taskbar never resizes one) and `build/logo-20..40.png` from it. The start screen shows `icon.png`; the 20 px title-bar logo (`LOGO_HTML`) uses the ready-made files by `srcset`, because Chromium shrinking 512 → 25 px looks soft. Every size is a plain downscale (premultiplied Lanczos): don't sharpen, boost colour or firm up the glass for small sizes, it turns the thin lines into specks. The taskbar uses the .exe's icon through the Start-menu shortcut (same AppUserModelID), not the window icon: Windows picks the 40 px entry at 125% and shrinks it to 30 px. The .exe icon is `build/icon.ico` (`build.win.icon`; a PNG there makes electron-builder generate a coarse 7-size icon). The PDF file icon is `build/pdf-document-v<N>.ico`: Windows caches file-type icons by path, so when the logo changes, bump `LOGO_VERSION` in `make-icons.py` and the `fileAssociations` icon path, or Explorer keeps the old picture. ICO sizes under 256 must be plain 32-bit bitmaps (only 256 as PNG): with PNG-compressed small sizes Explorer shows a blank page icon. The About box (title-bar logo or More → About) shows `__VERSION__`, which `tools/build.mjs` reads from package.json, so bumping `version` there is all a release needs.
- Ruler (`ui/ruler.ts`): a screen overlay in the stage. While it shows, `canvas/rulerState.ts` holds a `near(clientX, clientY)` hook; `InkTool.down` asks it and, near the top edge, projects every point onto that edge (converted with `Surface.clientToScene`).
- `src/renderer/pdf/viewer.ts` — wraps pdf.js `PDFViewer`. `pdfio.ts` — reads/writes our annotations with @cantoo/pdf-lib.
- Laser pointer (`tools/laser.ts`): draws only on the top canvas with a requestAnimationFrame loop that stops once the trail has faded; it never adds objects or calls `commit()`.
- Copy area as picture (`tools/snip.ts` → `Surface.capture` → Annotations 'capture' event → `App.copyArea`): pdf.js renders the page area at 220 dpi, `PageLayer.renderArea` adds the annotations (alignment guides off during the export, they crash it), main puts the PNG on the clipboard (`clipboard:write-image`).
- `src/renderer/canvas/` — one Fabric canvas per page (`layer.ts`), coordinator with undo (`annotations.ts`), tools in `tools/`. `canvasView.ts` is the infinite-canvas camera; in canvas mode `Annotations` drives a single layer (index 0) from it instead of pdf.js pages.
- Favourite pens: `toolSettings.pen.favs` (max 9, three defaults); keys 1 to 9 call `App.useFavouritePen` (like P: the rail stays quiet); the pen flyout's Favourites row edits the list.
- `src/renderer/canvas/textHighlight.ts` — highlight from selected text (pdf.js text layer → one box per line). `ui/textBar.ts` — the bar over selected text (reading mode only).
- Hold to make shapes: `InkTool` starts a timer on each move; if the pen stays within 4 px for 550 ms, `canvas/recognize.ts` (pure geometry) matches the stroke, and the stroke is committed as a shape (`makeShape`/`makePolygon` with the pen's style). Closed single-path shapes save as `/Polygon`.
- Circle to select (`canvas/circleSelect.ts`): on pen-up (after the scribble check, not after a held shape), `isLoop` wants ends within max(24 px, 15% of length) and a shoelace area ≥ 25% of a circle of the same length. Objects inside (`inPolygon` from the select tool) are found before the loop is added; the loop is committed as ink, then `Surface.offerSelect` shows a fixed "Select" chip at the loop's end for 4 s (any other press, key or wheel closes it). Tapping it removes the loop (its own commit), switches to the select tool and selects them. `toolSettings.pen.circle`.
- Scribble to erase: on pen-up, `canvas/scribble.ts` counts full-length back-and-forth turns along the stroke's main axis (PCA); 4 or more is a scribble. Ink, highlights, shapes, text and measures at least 40% inside its box are removed in one commit (one Undo), and the scribble is dropped. With nothing under it, it stays as ink. Pen only; `toolSettings.pen.scribble`.
- `src/renderer/pdf/templates.ts` — page backgrounds as PDF content (grid and dots are tiling patterns), new documents, insert page. `ui/pageDialogs.ts` — New PDF and Insert page dialogs.
- Your own bookmarks (`pdf/bookmarks.ts`): kept on `OpenDoc.bookmarks`, saved in `/InkPDFData` (`bookmarks`) and as outline entries marked `/InkPDF` at the end of the outline. `readInk` strips those entries (`stripInkOutline`), so the base never holds them. `changePages` remaps them like annotations.
- `src/renderer/ui/` — rail and flyouts (`rail.ts`), tab strip (`tabbar.ts`), sidebar, dialogs.
- Signature (`ui/signature.ts`): the pad draws with perfect-freehand; the PNG (4× the pad, cropped to the ink) is kept in localStorage `ink.signature` only, and placed as an ordinary `kind: 'image'` object 160 pt wide.
- `src/renderer/styles.css` — all styling, light/dark via variables.
- Sticky-note comments (`tools/comment.ts`): a fixed-size speech-bubble `Path` with `kind: 'comment'` and the text in the custom property `note`; saved as `/Text` annotations (`/Name /Comment`, NoZoom/NoRotate) with our icon as appearance. The editor opens 60 ms after the click so the click can't land on the dialog backdrop.
- Measure (`tools/measure.ts`): a locked-size `Group` (path + end ticks + label) with `kind: 'measure'` and `measure: { pts, closed, label }`; saved as a picture `/Stamp` named `Measurement` with the value as `/Contents`. Scene units are points, so paper mm = pt × 25.4/72; the scale (`{ ratio, unit }`, 1 mm on paper = ratio mm) is kept per file path in localStorage `ink.measureScales`. `measureHook.calibrate` makes the next distance set the scale instead of being kept.

## Invariants (break these and saved files go wrong)

- No backups or version copies: the owner wants the last save to be the only version. Don't add them back.
- No autosave: the owner removed it; saving happens only on Ctrl+S / Save. Don't add it back.
- Default mode on every open (owner's wish): `App.resetModes()` runs in `showDoc` (open file / new document, not page reloads). It stops present, zoom box, ruler, reading focus, Hide my annotations, sets page colour Normal and calls `resetToolSettings()`. Kept: favourite pens, own colour, stamps, signature, theme, Recent, window size, per-file measure scale and last page. Page colour is never stored.
- Full screen (F11, Present) hides Windows' caption buttons; main sends `app:fullscreen` and `#app.fullscreen` shows `.fs-controls` (Minimize, Exit full screen, Close). Esc leaves F11 full screen. More → Exit sends `app:quit` (each window still asks about unsaved changes).
- A save works on the tab it started from (`buildBytes(tab)`, path captured first), so switching tabs while it runs can't write one tab's PDF into another's file. `DocTab.rev` counts edits; an edit made during a save keeps the tab marked edited.

- Tabs: each tab (`DocTab` in `app.ts`) has its own pane (`.tab-pane`: scroll area, canvas host, rail), `DocViewer`, `Annotations`, `Sidebar` and undo history. Only the active pane is shown; `App.doc/view/ann/rail/canvas` are getters for the active tab and `el.container` is swapped on switch. Viewer/annotation events of a hidden tab must not touch the title bar (check `tab === this.tab`). Main keeps each window's open files (`win:set-files`) and asks the window to close (`app:close-request`), which asks about every edited tab.
- Split view (`ui/splitView.ts`, `App.splits`): a second `DocViewer` + `Annotations` in the tab's pane (`.tab-pane.split`), opened from `doc.getData()` of the left view and reloaded on its `pagesinit`. It never annotates: left changes are mirrored page by page with `PageLayer.restore`, and `.split-view .ink-layer` takes no pointer events. Closing waits a second before destroying its document, so pdf.js doesn't log dropped page loads.
- Scene units are PDF points in `page.getViewport({scale:1})` space. Layer transform = `viewport.transform × invert(base)`; this covers zoom, /Rotate and crop box.
- Turning one page (`App.rotatePage`) changes its `/Rotate` in the file, which turns its scene too, so its objects are turned with `canvas/rotateObjects.ts` (clockwise `(x, y) → (h − y, x)`, `w`/`h` = scene size before) and passed to `changePages` as `extra`.
- Saved annotations carry `/InkPDF true`; editable source JSON is in catalog `/InkPDFData`. On open, `readInk` strips both and restores objects as editable. Saving again must not duplicate (tested).
- Saves use `useObjectStreams:false` so `/InkPDFData` stays byte-searchable.
- Text boxes become `/FreeText` (`buildFreeText`): `Contents`/`DA`/`RC` for readers that redraw it, and an appearance in Helvetica that copies fabric's own line breaks and baselines (`_getTopOffset`, `getHeightOfLineImpl`, `_fontSizeFraction`); a line wider than in the app is narrowed with `Tz`. If any character is outside Helvetica's set (pdf-lib would silently turn it into '?'), the appearance is the 600 dpi picture instead.
- Equation/graph/image become `/Stamp` with a 600 dpi PNG appearance (`RASTER` in `pdfio.ts`); bitmaps are not upsampled; 36 MP cap.
- `/InkPDFData` is written as UTF-8 bytes (`flateStream` of a string keeps only the low byte of each character). `decodeData` reads older Latin-1-style data too.
- pdf.js removes unknown children of a page div on reset; a MutationObserver re-attaches layers. Don't remove it.
- Dark pages (`pages-dark` / `pages-auto` / `pages-warm` on `#app`, `App.pageColorNow`, not stored) is a CSS filter on `.canvasWrapper`, `.ink-layer`, `.annotationLayer` inside `.pdfViewer` and on thumbnails. Screen only: never change colours in the saved data for it.
- Hide my annotations (`App.toggleInk`) is `#app.ink-hidden` → `.ink-layer { visibility: hidden }`, screen only. `setAnnotating(true)`, and any `mode`/`change` event of the tab's `Annotations` while hidden, remove it, so nothing is drawn or added unseen.
- Reading mode: `.ink-layer` has `pointer-events:none` so text selection and links work.
- Open order: `ann.reset()` must run before `view.open()`. `open()` resolves after 'pagesinit' (it sets the start zoom there; pdf.js ignores earlier scale changes), and 'pagesinit' starts the page observer that `reset()` would otherwise disconnect.
- Notes list (`notes.ts`, sidebar Notes tab) reads `ann.snapshot()` JSON only: boxes come from the stored geometry, highlight text from pdf.js text content (characters split evenly along each item's baseline). Export goes through `file:export-text` in main.
- Notes list search (`filterNotes` in `sidebar.ts`): each row carries `data-kind` and `data-search`; the search box and type menu hide rows (and empty page headings) in place, so typing keeps focus; the query and type survive the list's rebuilds.
- Clipboard: Electron 45 has only the async `clipboard.read/write/has` API (no readImage). Copying annotations clears the system clipboard so an older picture doesn't win on Ctrl+V.
- Open where you left off (`ui/places.ts`): `wireViewer` records each tab's page by file path (lowercase) on `pagechanging`, batched into localStorage `ink.places` (300 files); `showDoc` goes there. Page 1 forgets the file. The first `pagechanging` of an open fires before `tab.doc` is set, so it can't overwrite the saved page.
- Page insert/delete (`App.changePages`) rewrites the base bytes with pdf-lib, remaps annotation page indexes, then reloads (reset → open). Undo is the toast; it is not in the annotation undo stack.
- Covers (study tape) are `texthl` paths in `COVER_COLOR` with `source-over` and opacity 1 (`isCover`); `pdfio` saves them as a Highlight with a Normal blend, so other readers show them solid too. Peeking (`togglePeek`, a click while reading, handled in `Annotations`) lowers the opacity only between the canvas's `before:render` and `after:render`, so the object and its saved JSON never change.
- Text highlights are Fabric paths of kind `texthl` (one closed rectangle per line, fixed in place: select, recolour, delete only). Saved as `/Highlight` with `/QuadPoints` per box in the order top-left, top-right, bottom-left, bottom-right as seen on the page, plus a Multiply appearance.
- Clean copy (`ui/cleanCopy.ts`, pure, unit-tested): joins selected lines with spaces, re-joins a lowercase word cut by a hyphen at a line end, keeps a paragraph break at an empty line or a short line that ends a sentence (never the first line, which the selection may cut). The text bar's two copy buttons and Ctrl+Shift+C use it; Ctrl+C is unchanged.
- Infinite canvas files: `/InkPDFData` has a `canvas` field (`bg`, `view`). The page is regenerated on every save from the content bounds + 24 pt; transform user→scene is `[k,0,0,-k,left,bottom]` (k = UserUnit, >1 only past 14,000 pt). The screen background (CSS) and the PDF pattern both anchor cells at scene multiples of `CELL`.
- Untitled documents have `doc.path === ''`; Save goes to Save As (main resolves a bare name into Documents). New PDF and Open in a window that has a document open a new tab (`win:new` with a spec still starts a window with a new document; `app:initial` returns it as `newDoc`).
- Back after links (`ui/jumps.ts`): `DocViewer` sets a `Jumps` object as the pdf.js link service's history (`setHistory`), so links, contents entries and GoBack/GoForward named actions record and restore `viewer._location`. It doesn't use pdf.js `PDFHistory` (that writes to `window.history`, which tabs would share).
- Merge/split (`pdf/combine.ts`): Add pages from PDF copies pages with `PDFObjectCopier` inside `changePages` (sync) and passes the source's editable data as `extra`; infinite-canvas sources are added with their annotations unmarked (plain annotations). Extract pages writes new files through `file:write-copy` (never the open file; per-page files never replace existing ones), and never changes the open document.
- Presenting (`ui/present.ts`, F5) switches pdf.js to `ScrollMode.PAGE`, no spread and `page-fit`, adds `#app.presenting` (CSS hides the title bar, tabs, sidebar and the rail unless drawing) and full screen; `stop()` restores all of them. Its keys are a capture-phase `keydown` on `window`, so they run before `App.onKey`.
- Quick tools (title bar, P/H/E) set `rail.quiet`, so the rail stays hidden; their flyout is anchored under the button (`from-top`).
- Zoom box (`ui/zoomBox.ts`, Z): strip strokes are mapped to scene points (`box + strip px / mag`) and added to the page layer with `makeInkPath`, so they are ordinary `ink`/`highlight` objects. The strip redraws a page's objects with `o.render(ctx)`; it turns off the canvas's `skipOffscreen` and each object's `objectCaching` while it does, or off-screen objects vanish and cached ones blur. Box width is a share of the page width (`ink.zoomBox`).
- Title bar is a 3-column grid; media queries drop the Annotate word (<1120px), fit/rotate (<960px), quick tools (<760px).
- Stamps (`canvas/stamps.ts`) are `kind: 'image'` SVG pictures drawn 6× and scaled down. The SVG's `data-ink-stamp` attribute holds the name; `stampName()` reads it from the data URL, and `pdfio` writes it as the Stamp's `/Name` (the Notes list calls them Stamp). Your own stamps: localStorage `ink.stamps`.
- Page moves also go through `App.changePages`, using `movePage` in `templates.ts`, not pdf-lib's `removePage` (which deletes the page object). It copies inherited Resources/MediaBox/CropBox/Rotate onto the page first, so pages from nested page trees keep their look. Sidebar drag: `Sidebar.onMovePage`.
- Duplicate page (`duplicatePage` in `templates.ts`, via `App.changePages`): a shallow clone of the page dict, so Contents and Resources are shared; Annots and StructParents are dropped. The page's annotations are copied with new ids as `extra`.

## Known gaps / improvement ideas

- Equations and graphs are images in other readers.
- Encrypted PDFs are saved unencrypted.
- No Read Aloud, no form-field editing beyond filling.
- Installer is unsigned.

## Screen-only helpers

- Reference preview on hover (`ui/refPreview.ts`): one document-level `mouseover` listener watches `section[data-internal-link] a` in the active tab's container. The link's href is pdf.js's `getDestinationHash` (escaped name or JSON explicit dest, or `page=N`); `resolveHref` turns it back into page + top, and the target page is rendered into a 520 px popup (side margins cut, a blue mark at the target line). Reading mode only; off switch in View (`ink.refPreview`).

- Reading focus (`ui/focusLine.ts`): two shades in the stage (`pointer-events: none`) above and below a band that follows the pointer; size (1/3/5 lines) in localStorage `ink.focusLine`.
