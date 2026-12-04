# Test PDF input on AWS

Terraform creates one server with its own copy of the web app and the recognition service,
for private testing.

- Only your IP address can open it. The live website does not change.
- It uses plain `http`, so the connection is **not encrypted**. Do not upload anything sensitive.
- It **stops 30 minutes after every start**, even in the middle of a conversion.
- It has 4 GB of memory (`c7i-flex.large`). For 8 GB, add `-var instance_type=m7i-flex.large`.
- Rough cost in Stockholm, so check current prices: about $0.10 an hour while running, and about
  $2.50 a month for its disk until you destroy it.

## Once, on your computer

The AWS CLI is only used to sign in.

```powershell
winget install Hashicorp.Terraform
winget install Amazon.AWSCLI
```

Open a new terminal and sign in through the browser. Give `eu-north-1` as the region.

```powershell
aws login
```

## Create or start the server

```powershell
cd infra\pdf-server
terraform init      # first time only
terraform apply     # read the plan, then type yes
```

Open the `website` address it prints. After the first apply the server still has to build the
app, so the page takes several minutes to appear, and those count towards the 30 minutes.

Run `terraform apply` again to start a stopped server, or after your IP address changed. It
prints the new address. To keep it up longer next time it is created:
`terraform apply -var auto_stop_minutes=60` (this replaces the server, which builds again).
Use the same `-var` on later runs, or the server is replaced once more.

## Finished

```powershell
terraform destroy
```

This removes everything, so nothing is left to pay for. Terraform remembers what it created in
`terraform.tfstate` in this folder. Keep that file until you have destroyed the server; it is
not committed.

## If `terraform apply` cannot find your credentials

Add this to `%USERPROFILE%\.aws\config`, then run `$env:AWS_PROFILE = "terraform"`:

```ini
[profile terraform]
region = eu-north-1
credential_process = aws configure export-credentials --profile default --format process
```

## If the page does not appear

In the EC2 console, select the server, **Connect > Session Manager**, then:

```bash
sudo tail -n 50 /var/log/cloud-init-output.log   # building the app
sudo docker logs --tail 50 modulens              # the recognition service
sudo docker logs --tail 50 web                   # the web page
systemctl list-timers autostop.timer             # time left
```
