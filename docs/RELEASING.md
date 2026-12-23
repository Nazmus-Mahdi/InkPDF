# Releasing Ink PDF

The owner tests on their Windows PC first, then asks Claude Code on that PC to "release". These are the steps. Run them in PowerShell from the repository folder. Don't release from a branch other than `main`, and don't release a version that already has a GitHub release.

## Needs (once per PC)

- Git, and Node.js 22 or later (`node -v`).
- GitHub CLI (`gh --version`), signed in to an account that can push to `Nazmus-Mahdi/duet-pdfink` (`gh auth status`; if not, `gh auth login`).

## Steps

1. Get the latest `main`, with nothing uncommitted:
   ```powershell
   git checkout main
   git pull
   git status          # must say "nothing to commit"
   ```
2. Read the version and check it isn't released yet:
   ```powershell
   $v = (Get-Content package.json -Raw | ConvertFrom-Json).version
   gh release view "v$v" --repo Nazmus-Mahdi/duet-pdfink   # must fail with "release not found"
   Test-Path "docs\release-notes\$v.md"                    # must be True
   ```
3. Install and check:
   ```powershell
   npm ci
   node node_modules/electron/install.js
   npm run typecheck
   npm run test:unit
   ```
   (`npm test` runs the full end-to-end tests too; it takes about 10 minutes, and its windows stay off the screen.)
4. Build the installer:
   ```powershell
   npm run dist
   Test-Path "release\Ink-PDF-Setup-$v.exe"                # must be True
   ```
5. Publish the release, tagged `v<version>` on `main`, named `Ink PDF <version>`, with the installer attached and the notes from `docs/release-notes/<version>.md`:
   ```powershell
   gh release create "v$v" "release\Ink-PDF-Setup-$v.exe" --repo Nazmus-Mahdi/duet-pdfink --target main --title "Ink PDF $v" --notes-file "docs\release-notes\$v.md" --latest
   ```
6. Check it: `gh release view "v$v" --repo Nazmus-Mahdi/duet-pdfink` lists `Ink-PDF-Setup-<version>.exe`, and the release page shows the notes.

If a step fails, stop and say which one; don't change the version or the code to make it pass.

## Before a release (on the development side)

- Bump `version` in `package.json` (the About box and the installer name come from it) and the installer name in `README.md` and `docs/GUIDE.md`.
- Add the version to `CHANGELOG.md` and write `docs/release-notes/<version>.md`. The notes cover everything since the last release that was really published on GitHub (check `gh release list`).
