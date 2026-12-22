# Changelog

## Unreleased

Fixed:
- **Split view** is never greyed out any more. It has its own button in the title bar, and with no PDF open (or on an infinite canvas) it says why instead of doing nothing. Ctrl+\ also works on keyboards where Ctrl changes the key. Closing a tab closes its split view.

## 1.1.0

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
