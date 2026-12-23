# Security

## Report a problem

Found something that could harm people who use Ink PDF? Please don't open a public issue. Use **[Report a vulnerability](https://github.com/Nazmus-Mahdi/InkPDF/security/advisories/new)**, which only the developer can read. Say what you did, what happened, and which version you have (click the logo in the app to see it).

Fixes are made for the newest version only.

## What the app does with your files

- PDFs, notes, recordings and handwriting stay on your computer. Reading scans and handwriting happens there too.
- Ink PDF goes online in one case: a note that shows a picture from a website loads that picture.
- There is no account, no tracking and no advertising.
- A PDF or note is written only when you press Ctrl+S or Save.

## Download it from here

Get the installer only from the [Releases](https://github.com/Nazmus-Mahdi/InkPDF/releases/latest) page. It isn't signed, so Windows SmartScreen may warn. GitHub shows the SHA-256 of the file beside it; to compare it with yours, run this in PowerShell:

```powershell
Get-FileHash .\Ink-PDF-Setup-1.5.0.exe
```
