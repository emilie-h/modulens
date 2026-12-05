# The live service. Terraform reads this file by itself. Without it a deployment is private.
public  = true
origins = ["https://dht7ccjpw1giu.cloudfront.net"]
# The robot check. The secret itself is stored in AWS under this name (README.md).
turnstile_parameter = "/modulens-pdf/turnstile-secret"
