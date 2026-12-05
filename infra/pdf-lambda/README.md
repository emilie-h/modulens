# PDF input on AWS Lambda

The recognition service without a server: nothing runs while nobody uses it.

```
browser ──asks──> API function ──> DynamoDB (jobs, limits)
browser ──PDF───> S3 ──> queue ──> worker function (reads the score) ──> S3
browser ──asks──> API function <── progress and result
```

- **Public** for the live website, as set in `live.auto.tfvars`. Without that file the service
  answers only under an address containing a secret.
- **Robot check:** an upload needs a passed Cloudflare Turnstile check. See below.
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

## The robot check

Cloudflare Turnstile, which is free. It has a widget with two keys:

- the **site key** is public. The website is built with it: repository variable
  `TURNSTILE_SITE_KEY`, and `BotCheckOrigin=https://challenges.cloudflare.com` in the hosting
  stack (see below);
- the **secret key** is stored in AWS, so that it is in no file and not in Terraform's state:

  ```powershell
  $s = Read-Host "Turnstile secret key" -MaskInput
  aws ssm put-parameter --region eu-north-1 --name /modulens-pdf/turnstile-secret `
    --type SecureString --value $s
  ```

  Add `--overwrite` to change it. A running service notices when the old one is refused.

The widget has to list the website's hostname. `turnstile_parameter` in `live.auto.tfvars` makes
the service ask for the check. To switch it off, remove that line and run `terraform apply`; the
website may keep sending tokens. If the secret cannot be read or Cloudflare cannot be reached,
uploads are refused. `terraform destroy` leaves the parameter:
`aws ssm delete-parameter --region eu-north-1 --name /modulens-pdf/turnstile-secret`.

The check does not cover status requests: the upload limits and the flood switch stay.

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

## The website

The live website offers PDF input because:

- the repository variables `PDF_SERVICE_URL` and `PDF_STORAGE_URL` hold the outputs
  `service_url` and `storage_url`, and the website is built with them (and with
  `TURNSTILE_SITE_KEY`);
- the hosting stack allows their origins:

  ```powershell
  aws cloudformation deploy --region eu-north-1 --stack-name modulens --template-file infra/hosting.yml `
    --capabilities CAPABILITY_IAM --parameter-overrides "ConnectSources=<service origin> <storage origin>" `
    "BotCheckOrigin=https://challenges.cloudflare.com"
  ```

To take PDF input off the website, delete the two variables, run the CI workflow on `main`, set
`ConnectSources='none'`, and remove or run `terraform destroy` on the service.

Upgrade the AWS account from the Free plan before its credit or term runs out.

## If a score fails

```powershell
aws logs tail /aws/lambda/modulens-pdf-worker --since 1h
aws logs tail /aws/lambda/modulens-pdf-api --since 1h
```
