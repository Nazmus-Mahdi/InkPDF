# Ink PDF Web Clipper

A Chrome button that saves the page you are reading as a Markdown note in Ink PDF, in the `clippings` folder of your notes.

| | |
|:---:|:---:|
| <img src="../docs/images/web-clip-popup.png" alt="The button's popup over a web page: the note's name, a preview, and Save to Ink PDF" width="420"><br>**Click the button, then Save** | <img src="../docs/images/web-clip-note.png" alt="The saved page as a note in the clippings folder in Ink PDF" width="420"><br>**The page is a note in Ink PDF** |

## Put it in Chrome (once)

1. Install an Ink PDF that has web clips, start it once, and open or create a notes folder.
2. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `clipper` folder.
4. Click the puzzle-piece button in Chrome's toolbar and pin **Ink PDF Web Clipper**.

Keep the folder where it is: Chrome reads the button from it. After an update, click the round arrow on its card in `chrome://extensions`.

## Use it

1. On a page, click the Ink PDF button. Select some text first to save only that part.
2. Change the name if you like, then click **Save to Ink PDF** (or press Enter).
3. The first time, Chrome asks whether to open Ink PDF. Tick **Always allow** and click **Open**.

The note is saved without opening Ink PDF's window. If Ink PDF is closed, it starts hidden, saves, and closes. The notes folder you opened last is used. A clip never replaces a note: a second one is called `Title 1`.

Good to know:

- The note goes through the clipboard, so it replaces what you had copied.
- The button can't tell whether the note was saved. If something goes wrong, Ink PDF shows a Windows notification.
- Pictures stay on the web: the note links to them.
- Chrome's own pages, the Web Store and PDFs can't be clipped.
- The button can only read a page when you click it, and sends nothing over the internet.

The code has no build step. Libraries and their licences are in `vendor/`.
