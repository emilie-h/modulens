# PDF input on AWS Lambda

The recognition service without a server: nothing runs while nobody uses it.

```
browser ──asks──> API function ──> DynamoDB (jobs, limits)
browser ──PDF───> S3 ──> queue ──> worker function (reads the score) ──> S3
browser ──asks──> API function <── progress and result
```

- **Private by default.** The service answers only under an address containing a secret. Set
  `public = true` to open it to anyone.
- **Limits:** 20 MB and 12 pages, 6 uploads an hour from one address, 50 a day in all, 2 scores
  read at once, 15 minutes for a score.
- **Files:** the PDF is deleted once read; results and job records are deleted after about a day.
- **Speed:** about a minute for the first page after a quiet spell, then roughly 40 seconds a
  page (measured on one page).
- **Cost:** reading fits in Lambda's free allowance at light use (about 37 hours a month at
  3 GB). The stored image and files cost some tens of cents a month. Check current prices.

## Deploy

Needs Docker Desktop running, Terraform and the AWS CLI.

```powershell
aws login
cd infra\pdf-lambda
python deploy.py      # builds and uploads the image, then asks before applying
```

It ends by printing how to start the web app against the new service. Run it again after
changing anything in `server/`.

## Remove

```powershell
terraform destroy
```

Terraform's state (`terraform.tfstate`) holds the secret and stays on this computer. Keep it
until you have destroyed the service.

## Before making it public

- Decide about the known Pillow vulnerabilities, since strangers will be uploading files.
- Tell users on the web page that their PDFs are uploaded.
- Put a visible link to the source code on the web page (see `server/NOTICE.md`).
- Deploy with `public = true` and your site's address in `origins`, build the website with
  `VITE_PDF_SERVICE_URL` and `VITE_PDF_STORAGE_URL`, and add both origins to `connect-src` in
  `infra/hosting.yml`.
- Upgrade the AWS account from the Free plan before its credit or term runs out.

## If a score fails

```powershell
aws logs tail /aws/lambda/modulens-pdf-worker --since 1h
aws logs tail /aws/lambda/modulens-pdf-api --since 1h
```
