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
instrument presets, and the full landing page.

## Known limits

- Tablature fret numbers are not updated, and guitar chord diagrams are removed (both with a warning).
- Custom key signatures and microtones are left unchanged (with a warning).

## Deploy to AWS

The built app is static files, so it needs no server: a private S3 bucket behind CloudFront.
GitHub Actions (`.github/workflows/ci.yml`) tests every pull request, and each push to `main`
also deploys, once the setup below is done. GitHub signs in to AWS with short-lived OIDC
credentials, so no AWS keys are stored in GitHub.

One-time setup:

1. Create the AWS resources. In the AWS console, pick a region, such as Frankfurt
   (`eu-central-1`). Open **CloudFormation** and go through its four screens:

   - **Step 1, Create stack:** choose **Create stack > With new resources (standard)**. Keep
     **Choose an existing template**, select **Upload a template file**, pick `infra/hosting.yml`,
     and choose **Next**.
   - **Step 2, Specify stack details:** set **Stack name** to `modulens`. Under **Parameters**,
     keep the defaults. The exception: if **IAM > Identity providers** already lists
     `token.actions.githubusercontent.com`, set `CreateOidcProvider` to `false`. Choose **Next**.
   - **Step 3, Configure stack options:** keep the defaults. At the bottom, under
     **Capabilities**, tick the box acknowledging that the template may create IAM resources.
     Choose **Next**.
   - **Step 4, Review and create:** check the settings and choose **Submit**.

   Wait until the stack status is `CREATE_COMPLETE`. This takes a few minutes.
2. In GitHub, under **Settings > Environments**, create `production`. Under **Deployment branches
   and tags**, allow only `main`. AWS trusts any job in this environment, so this rule is what
   keeps other branches from deploying.
3. Under **Settings > Secrets and variables > Actions > Variables**, add these repository
   variables, using the stack's **Outputs** tab:

   | Variable | Value |
   | --- | --- |
   | `AWS_REGION` | the region from step 1 |
   | `AWS_ROLE_ARN` | `DeployRoleArn` |
   | `SITE_BUCKET` | `BucketName` |
   | `SITE_URL` | `SiteUrl` |
   | `CLOUDFRONT_DISTRIBUTION_ID` | `DistributionId` |

   You can find the values in the stack's **Outputs** tab. If you created the stack before
   `DistributionId` existed, update it from the current `infra/hosting.yml` first. The deploy
   role needs the new `refresh-cdn` permission. The deploy job fails if a variable is missing.
4. Under **Actions > CI**, choose **Run workflow** on `main`. The site shows an error until this
   first deploy. The job fails if the live site lacks the Content Security Policy, but by then
   the new files are already uploaded.

`GitHubSubject` in the template names this repository by its names and numeric IDs. Change it for
a fork, or after renaming or transferring the repository.

To roll back, revert the commit and push. Old files under `assets/` stay in the bucket.

## Security

Score files are treated as untrusted.

- **Limits:** 10 MB per upload, 40 MB and 1000 files when unpacked, and no XML entity
  declarations. Out-of-range keys, pitches and note dots are ignored.
- **Output:** text from a score is escaped in generated MusicXML. React escapes it on screen,
  and score previews are shown as images, so nothing in them can run. No raw HTML is injected.
- **Content Security Policy:** production builds load only the app's own files and block
  scripted network requests. It is not applied by `npm run dev`.
- **Hosting:** CloudFront sends these headers over HTTPS (`infra/hosting.yml`), and so does
  `npm run preview`. Another host must send `SECURITY_HEADERS` (`web/vite.config.ts`) too. The
  `<meta>` tag in the build does not cover the score-drawing worker or stop other sites from
  framing the app. After changing the policy, update the stack with the new template; a deploy
  uploads only the app.

Tests for hostile files are in `web/src/core/security.test.ts`. Run `npm audit` after changing
dependencies. `server/` and `spike/` are not part of the app and were not security reviewed.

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
