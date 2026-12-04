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
- **Monthly budget:** 28 hours of reading (`monthly_hours`), then uploads are refused until the
  next month (UTC). 15 minutes are set aside while a score is read.
- **Flood switch:** more than 3000 requests in five minutes (`flood_requests`) switch the
  service off. It reacts within minutes, so some requests still get through. See below.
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

## The flood switch

To be told by email, add the address in the AWS console, so that it is not written in any file
here: Amazon SNS (region of the service) > Topics > `modulens-pdf-flood` > Create subscription >
protocol Email. Then follow the link AWS sends. `terraform destroy` removes the topic with it.

To turn the service on again after it was switched off:

```powershell
terraform apply
```

## Remove

```powershell
terraform destroy
```

Terraform's state (`terraform.tfstate`) holds the secret and stays on this computer. Keep it
until you have destroyed the service.

## Before making it public

- Decide about the known Pillow vulnerabilities, since strangers will be uploading files.
- Consider telling users on the web page that their PDFs are uploaded.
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
