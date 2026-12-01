# Modulens

Transpose a score to another key in the browser. No account, and the file stays on your device.

## Run it locally

Needs Node.js 24 (the version it was built and tested with).

```powershell
cd web
npm install
npm run dev
```

Then open <http://localhost:5173>. Stop the server with `Ctrl+C`.

## What works now

- Input: MuseScore 3 or 4 (`.mscz`, `.mscx`) and MusicXML (`.musicxml`, `.xml`, `.mxl`), by drag
  and drop or file picker. MuseScore support has been tried on one real MuseScore 4 piano file;
  MuseScore 3, transposing instruments and chord symbols are covered only by small test cases.
- Transpose by key or semitones, with extra octaves
- Preview of the original and transposed score
- Download as MusicXML, or as MuseScore when the input was a MuseScore file. The MuseScore
  download edits your original file, so layout and styling are kept.

## Not built yet

PDF input, MuseScore export from MusicXML input, PDF / MIDI / audio export, playback and A/B comparison,
instrument presets, the full landing page, and deployment files.

## Known limits

- Tablature fret numbers are not updated, and guitar chord diagrams are removed (both with a warning).
- Custom key signatures and microtones are left unchanged (with a warning).

## Security

Score files are treated as untrusted.

- **Limits:** 10 MB per upload, 40 MB and 1000 files when unpacked, and no XML entity
  declarations. Out-of-range keys, pitches and note dots are ignored.
- **Output:** text from a score is escaped in generated MusicXML. React escapes it on screen,
  and score previews are shown as images, so nothing in them can run. No raw HTML is injected.
- **Content Security Policy:** production builds load only the app's own files and block
  scripted network requests. It is not applied by `npm run dev`.
- **When hosting:** send the headers in `SECURITY_HEADERS` (`web/vite.config.ts`). `npm run
  preview` already does. The `<meta>` tag in the build does not cover the score-drawing worker
  or stop other sites from framing the app. Serve over HTTPS.

Tests for hostile files are in `web/src/core/security.test.ts`. Run `npm audit` after changing
dependencies. `server/` and `spike/` are not part of the app and were not security reviewed.

## Checks

```powershell
npm test         # unit tests
npm run build    # type check and production build
```

With the dev server running, the browser test needs a Chromium-based browser:

```powershell
$env:BROWSER_PATH = "C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
node e2e/smoke.mjs $env:TEMP
```

`spike/` holds the PDF recognition experiments. They are not part of the app.

`server/app/lyrics.py` places recognised lyric text under the notes. It is the start of PDF
support and is not connected to the app. Its tests run from `server/`:

```powershell
.venv\Scripts\python -m pytest
```
