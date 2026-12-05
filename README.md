# Modulens

Transpose a score to another key in the browser. No account. Score files stay on your device;
only PDFs are sent to the recognition service to be read.

**Live:** <https://dht7ccjpw1giu.cloudfront.net>

[![CI](https://github.com/emilie-h/modulens/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/emilie-h/modulens/actions/workflows/ci.yml)
[![Security](https://github.com/emilie-h/modulens/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/emilie-h/modulens/actions/workflows/security.yml)

## How it runs

```mermaid
flowchart LR
  subgraph GitHub
    actions[GitHub Actions]
  end
  browser((Browser))
  turnstile[Cloudflare Turnstile]
  subgraph AWS
    cdn[CloudFront] --> site[(S3: website)]
    api[API Lambda]
    table[(DynamoDB: jobs, limits)]
    files[(S3: PDFs and results)]
    queue[SQS queue]
    worker[Worker Lambda: reads the score]
    alarm[Flood alarm] --> switch[Switch Lambda]
  end
  actions -- "OIDC, no stored keys" --> site
  browser --> cdn
  browser -- robot check --> turnstile
  browser -- "ask to upload, ask for progress" --> api
  api -- verify token --> turnstile
  api --> table
  browser -- "signed upload" --> files
  files --> queue --> worker
  worker --> files
  worker --> table
  api -. too many requests .-> alarm
  switch -. turns off .-> api
```

| Area | What is used |
| --- | --- |
| Delivery | GitHub Actions: tests, browser smoke test, build, deploy of the website, check of the live security headers |
| Infrastructure as code | CloudFormation for the website ([infra/hosting.yml](infra/hosting.yml)), Terraform for the PDF service ([infra/pdf-lambda](infra/pdf-lambda/README.md)), deployed from a computer for now |
| Security checks | CodeQL, gitleaks, dependency review, pip-audit, npm audit, checkov, OWASP ZAP, SBOM |
| Cost control | Upload limits, a monthly reading budget, and a switch that turns the service off under a flood of requests |

## Decisions and lessons

- **No server to pay for.** Reading a PDF takes minutes and gigabytes of memory but happens
  rarely, so it runs on Lambda behind a queue. An always-on machine would use up the account's
  credit, which the website shares.
- **Limit the bill before opening the door.** The monthly budget and the flood switch were built
  and tried on a private copy before PDF upload became public.
- **Secrets stay out of files.** GitHub signs in to AWS with OIDC. The robot check's secret is in
  AWS Systems Manager, so it is neither in Git nor in Terraform's state.
- **Order matters when tightening headers.** Requiring Trusted Types would have broken the build
  already online, so the new website was uploaded first and the hosting stack updated after it.
  The deploy's header check failed in between, as it should.
- **Accepted risks are written down.** Skipped scanner findings carry their reason
  ([server/pip-audit-ignore.txt](server/pip-audit-ignore.txt), and the template), and the ignored
  vulnerabilities come back on their review date.

## Run it locally

Needs Node.js 24 (the version it was built and tested with).

```powershell
cd web
npm install
npm run dev
```

Then open <http://localhost:5173>. Stop the server with `Ctrl+C`.

To open PDFs, also run the recognition service in a second terminal (see
[PDF recognition service](#pdf-recognition-service) for its Python setup):

```powershell
cd server
.venv\Scripts\python -m app.api --port 8000
```

## What works now

- Input: MuseScore 3 or 4 (`.mscz`, `.mscx`) and MusicXML (`.musicxml`, `.xml`, `.mxl`), by drag
  and drop or file picker. MuseScore support has been tried on one real MuseScore 4 piano file;
  MuseScore 3, transposing instruments and chord symbols are covered only by small test cases.
- PDF input, with a progress bar, through the recognition service. Up to 20 MB and 12 pages.
  Notes and words can be misread, and bars of the wrong length are listed as warnings.
- Transpose a semitone at a time with the − and + buttons beside the playback controls, up to
  two octaves either way. The resulting key is shown next to them.
- Preview of the original and transposed score
- Playback that highlights the bar being played and turns the pages, with looping. Click a bar
  to jump to it. It carries on from the same place when you switch between original and
  transposed. All parts use one soft,
  piano-like sound made in the browser, and percussion is not played.
- Download as MusicXML, compressed MusicXML (`.mxl`), PDF or MIDI, or as MuseScore when the
  input was a MuseScore file. The MuseScore download edits your original file, so layout and
  styling are kept. The PDF holds pictures of the pages, so its text cannot be selected.

## Not built yet

MuseScore export from MusicXML or PDF input, audio export, instrument sounds,
and instrument presets. A build offers PDF input only when
`VITE_PDF_SERVICE_URL` is set, as the live website's is. The live website also asks for a
Cloudflare Turnstile robot check, shown on the start page, before an upload ([infra/pdf-lambda](infra/pdf-lambda/README.md)).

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
  scripted network requests, except to the PDF service when the build names one, and to
  Cloudflare for its robot check. It also requires Trusted Types, so the browser refuses text as
  HTML or script (`web/src/core/trustedTypes.ts`). It is not applied by `npm run dev`.
- **Hosting:** CloudFront sends these headers over HTTPS (`infra/hosting.yml`), and so does
  `npm run preview`. Another host must send `SECURITY_HEADERS` (`web/vite.config.ts`) too. The
  `<meta>` tag in the build does not cover the score-drawing worker or stop other sites from
  framing the app. After changing the policy, update the stack with the new template; a deploy
  uploads only the app.

Tests for hostile files are in `web/src/core/security.test.ts`. Run `npm audit` after changing
dependencies. `server/` and `spike/` are not part of the app and were not security reviewed.

## PDF recognition service

`server/` turns a PDF score into MusicXML (notes with homr, lyrics with OCR). The dev server
forwards `/api` to it on port 8000. Recognition is slow and needs memory: about 20 to 60 seconds
and 1.7 GB per page when memory is free, much more when the machine is swapping.

To put PDF input online, build the web app with `VITE_PDF_SERVICE_URL=https://your-service`,
list the web app in `MODULENS_ORIGINS`, and name the service in the `ConnectSources` parameter of
`infra/hosting.yml`.

```powershell
cd server
.venv\Scripts\python scripts\pdf_to_musicxml.py score.pdf out.musicxml   # try it, prints timings
.venv\Scripts\python -m app.api --port 8000                              # local server, localhost only
docker build -t modulens-server server                                    # production image
docker run --rm -p 8000:8000 --memory 3g modulens-server
```

The production service (`app/service.py`, FastAPI) limits uploads per address, caps the upload
size, sends security headers and hides internal errors. Settings are environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MODULENS_ORIGINS` | the local dev origins | Web app origins allowed to call it, comma separated |
| `MODULENS_MAX_UPLOAD_MB` | 20 | Largest PDF |
| `MODULENS_UPLOADS_PER_HOUR` | 6 | Uploads per address per hour |
| `MODULENS_REQUESTS_PER_MINUTE` | 120 | All requests per address per minute |
| `MODULENS_MAX_JOBS` | 20 | Jobs kept at once, beyond that it answers 503 |
| `MODULENS_TRUST_PROXY` | false | Set to `true` only behind your own proxy, which must add `X-Forwarded-For` |

To test it on AWS, reachable only from your own address, see [infra/pdf-server](infra/pdf-server/README.md) (Terraform).

To run it on AWS Lambda instead, with no server running between uploads, see
[infra/pdf-lambda](infra/pdf-lambda/README.md).

It runs one worker and keeps jobs in memory, so run one copy. Put a proxy with HTTPS in front.
homr is AGPL-3.0, see `server/NOTICE.md` before putting this online.

## Checks

```powershell
npm test            # unit tests
npm run typecheck   # type check only
npm run build       # type check and production build
```

### Security checks

`.github/workflows/security.yml` runs on pull requests, on `main`, and every Monday:

| Check | Tool |
| --- | --- |
| Code analysis (SAST) | CodeQL for TypeScript and Python |
| Secrets in the history | gitleaks |
| Vulnerable dependencies | `npm audit` (in CI), `pip-audit`, dependency review on pull requests |
| Template misconfiguration | Checkov and `cfn-lint` on `infra/hosting.yml` |
| Running site (DAST) | OWASP ZAP baseline scan of the production build, and weekly of the live site |
| Parts list | CycloneDX SBOM, saved as a workflow artifact |

ZAP rules are in `.zap/rules.tsv`. In GitHub, also turn on secret scanning with push
protection and Dependabot alerts, and require the `web`, `server`, `infra`, CodeQL and ZAP
checks on `main` under **Settings > Branches**.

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

## Licence

Modulens is under the [GNU Affero General Public License v3.0](LICENSE). The software it uses
keeps its own licences, see [server/NOTICE.md](server/NOTICE.md).
