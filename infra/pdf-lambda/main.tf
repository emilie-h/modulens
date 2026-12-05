# Modulens PDF input on AWS Lambda. Nothing runs, and little is paid, while nobody uses it.
# Use deploy.py here, which also builds and uploads the image. See README.md.

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.28"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = "modulens-pdf" }
  }
}

variable "region" {
  type    = string
  default = "eu-north-1"
}

variable "image_tag" {
  description = "Tag of the worker image in the repository. deploy.py sets it."
  type        = string
  default     = ""
}

variable "public" {
  description = "false: only requests carrying the secret address are answered. true: anyone."
  type        = bool
  default     = false
}

variable "origins" {
  description = "Web pages allowed to use the service."
  type        = list(string)
  default     = ["http://localhost:5173", "http://localhost:4173", "http://localhost:5180"]
}

variable "turnstile_parameter" {
  description = "Systems Manager parameter holding the Turnstile secret. Empty: no robot check."
  type        = string
  default     = ""

  validation {
    condition     = var.turnstile_parameter == "" || startswith(var.turnstile_parameter, "/")
    error_message = "The name of the parameter starts with a slash."
  }
}

variable "memory_mb" {
  description = "Memory of the worker. New accounts are limited to 3008."
  type        = number
  default     = 3008
}

variable "workers" {
  description = "The most scores read at the same time."
  type        = number
  default     = 2

  validation {
    condition     = var.workers >= 2 && var.workers <= 5
    error_message = "Choose from 2 to 5."
  }
}

variable "uploads_per_hour" {
  type    = number
  default = 6
}

variable "uploads_per_day" {
  description = "For everyone together. It caps what a bad day can cost."
  type        = number
  default     = 50
}

variable "monthly_hours" {
  description = "Reading time for everyone together each month. 28 hours stays in the free allowance."
  type        = number
  default     = 28
}

variable "flood_requests" {
  description = "More requests than this in five minutes switch the service off."
  type        = number
  default     = 3000
}

data "aws_caller_identity" "current" {}

locals {
  name            = "modulens-pdf"
  monthly_seconds = floor(var.monthly_hours * 3600)
  # Written out, because the permissions have to exist before the function does.
  api_arn = "arn:aws:lambda:${var.region}:${data.aws_caller_identity.current.account_id}:function:modulens-pdf-api"
  # The worker is created once there is an image for it.
  ready = var.image_tag != ""
}

# The worker image

resource "aws_ecr_repository" "worker" {
  name         = local.name
  force_delete = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "worker" {
  repository = aws_ecr_repository.worker.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Storage is paid for, so keep only the last two images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 2 }
      action       = { type = "expire" }
    }]
  })
}

# Uploaded PDFs and results

resource "aws_s3_bucket" "files" {
  bucket        = "${local.name}-${data.aws_caller_identity.current.account_id}-${var.region}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "files" {
  bucket                  = aws_s3_bucket.files.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "files" {
  bucket = aws_s3_bucket.files.id

  rule {
    id     = "delete-after-a-day"
    status = "Enabled"
    filter {}

    expiration {
      days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_s3_bucket_policy" "files" {
  bucket = aws_s3_bucket.files.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "HttpsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.files.arn, "${aws_s3_bucket.files.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.files]
}

resource "aws_s3_bucket_cors_configuration" "files" {
  bucket = aws_s3_bucket.files.id

  cors_rule {
    allowed_origins = var.origins
    allowed_methods = ["POST"]
    allowed_headers = ["*"]
    max_age_seconds = 600
  }
}

# Jobs and rate limit counters

resource "aws_dynamodb_table" "jobs" {
  name         = local.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  ttl {
    attribute_name = "expires"
    enabled        = true
  }
}

# Uploads wait here, so that only a few are read at once

resource "aws_sqs_queue" "uploads" {
  name                    = "${local.name}-uploads"
  sqs_managed_sse_enabled = true
  # Longer than the worker can run, so a message is not handed out twice meanwhile.
  visibility_timeout_seconds = 960
  message_retention_seconds  = 21600
}

resource "aws_sqs_queue_policy" "uploads" {
  queue_url = aws_sqs_queue.uploads.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "s3.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.uploads.arn
      Condition = {
        ArnEquals    = { "aws:SourceArn" = aws_s3_bucket.files.arn }
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
      }
    }]
  })
}

resource "aws_s3_bucket_notification" "uploads" {
  bucket = aws_s3_bucket.files.id

  queue {
    queue_arn     = aws_sqs_queue.uploads.arn
    events        = ["s3:ObjectCreated:*"]
    filter_prefix = "uploads/"
  }

  depends_on = [aws_sqs_queue_policy.uploads]
}

# Permissions: each function gets only what it does

locals {
  secret_arn = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${var.turnstile_parameter}"

  roles = {
    api = concat([
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.jobs.arn]
      },
      # Putting uploads is what lets the function sign upload forms.
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = ["${aws_s3_bucket.files.arn}/uploads/*"] },
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = ["${aws_s3_bucket.files.arn}/results/*"] },
      ], [
      # The secret of the robot check, if there is one.
      for arn in var.turnstile_parameter == "" ? [] : [local.secret_arn] :
      { Effect = "Allow", Action = ["ssm:GetParameter"], Resource = [arn] }
    ])
    switch = [
      { Effect = "Allow", Action = ["lambda:PutFunctionConcurrency"], Resource = [local.api_arn] },
    ]
    worker = [
      { Effect = "Allow", Action = ["dynamodb:UpdateItem"], Resource = [aws_dynamodb_table.jobs.arn] },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:DeleteObject"]
        Resource = ["${aws_s3_bucket.files.arn}/uploads/*"]
      },
      { Effect = "Allow", Action = ["s3:PutObject"], Resource = ["${aws_s3_bucket.files.arn}/results/*"] },
      {
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
        Resource = [aws_sqs_queue.uploads.arn]
      },
    ]
  }
}

resource "aws_cloudwatch_log_group" "function" {
  for_each          = local.roles
  name              = "/aws/lambda/${local.name}-${each.key}"
  retention_in_days = 7
}

resource "aws_iam_role" "function" {
  for_each = local.roles
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "function" {
  for_each = local.roles
  name     = "work"
  role     = aws_iam_role.function[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(each.value, [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = ["${aws_cloudwatch_log_group.function[each.key].arn}:*"]
    }])
  })
}

# The worker

resource "aws_lambda_function" "worker" {
  count         = local.ready ? 1 : 0
  function_name = "${local.name}-worker"
  role          = aws_iam_role.function["worker"].arn
  package_type  = "Image"
  image_uri     = "${aws_ecr_repository.worker.repository_url}:${var.image_tag}"
  memory_size   = var.memory_mb
  timeout       = 900

  environment {
    variables = {
      TABLE           = aws_dynamodb_table.jobs.name
      BUCKET          = aws_s3_bucket.files.bucket
      MONTHLY_SECONDS = local.monthly_seconds
    }
  }

  depends_on = [aws_iam_role_policy.function, aws_cloudwatch_log_group.function]
}

resource "aws_lambda_event_source_mapping" "uploads" {
  count            = local.ready ? 1 : 0
  event_source_arn = aws_sqs_queue.uploads.arn
  function_name    = aws_lambda_function.worker[0].arn
  batch_size       = 1

  scaling_config {
    maximum_concurrency = var.workers
  }
}

# The web side: a small function with its own https address

data "archive_file" "api" {
  type        = "zip"
  output_path = "${path.module}/.terraform/api.zip"

  dynamic "source" {
    for_each = ["app/__init__.py", "app/cloud_store.py", "app/lambda_api.py", "app/turnstile.py"]
    content {
      filename = source.value
      content  = file("${path.module}/../../server/${source.value}")
    }
  }
}

# Part of the address while the service is private.
resource "random_password" "access" {
  length  = 32
  special = false
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  role             = aws_iam_role.function["api"].arn
  runtime          = "python3.12"
  handler          = "app.lambda_api.handler"
  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256
  memory_size      = 256
  timeout          = 15

  environment {
    variables = {
      TABLE            = aws_dynamodb_table.jobs.name
      BUCKET           = aws_s3_bucket.files.bucket
      PUBLIC           = var.public
      ACCESS_KEY       = var.public ? "" : random_password.access.result
      UPLOADS_PER_HOUR = var.uploads_per_hour
      UPLOADS_PER_DAY  = var.uploads_per_day
      MONTHLY_SECONDS  = local.monthly_seconds

      TURNSTILE_PARAMETER = var.turnstile_parameter
      # The robot check has to be passed on one of these pages.
      TURNSTILE_HOSTNAMES = join(",", [for origin in var.origins : regex("^https?://([^/:]+)", origin)[0]])
    }
  }

  depends_on = [aws_iam_role_policy.function, aws_cloudwatch_log_group.function]
}

resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"

  cors {
    allow_origins = var.origins
    allow_methods = ["GET", "POST"]
    allow_headers = ["content-type"]
    max_age       = 600
  }
}

# A public address needs both of these permissions.
resource "aws_lambda_permission" "url" {
  statement_id           = "public-address"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "invoke" {
  statement_id             = "public-address-invoke"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "*"
  invoked_via_function_url = true
}

# The flood switch: too many requests turn the web side off until someone turns it on again.
# "terraform apply" does that.

data "archive_file" "switch" {
  type        = "zip"
  output_path = "${path.module}/.terraform/switch.zip"

  dynamic "source" {
    for_each = ["app/__init__.py", "app/lambda_switch.py"]
    content {
      filename = source.value
      content  = file("${path.module}/../../server/${source.value}")
    }
  }
}

resource "aws_lambda_function" "switch" {
  function_name    = "${local.name}-switch"
  role             = aws_iam_role.function["switch"].arn
  runtime          = "python3.12"
  handler          = "app.lambda_switch.handler"
  filename         = data.archive_file.switch.output_path
  source_code_hash = data.archive_file.switch.output_base64sha256
  timeout          = 30

  environment {
    variables = {
      TARGET = aws_lambda_function.api.function_name
    }
  }

  depends_on = [aws_iam_role_policy.function, aws_cloudwatch_log_group.function]
}

resource "aws_sns_topic" "flood" {
  name = "${local.name}-flood"
}

resource "aws_sns_topic_subscription" "switch" {
  topic_arn = aws_sns_topic.flood.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.switch.arn
}

resource "aws_lambda_permission" "switch" {
  statement_id  = "flood-alarm"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.switch.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.flood.arn
}

resource "aws_cloudwatch_metric_alarm" "flood" {
  alarm_name          = "${local.name}-flood"
  alarm_description   = "Too many requests to the PDF service: it has been switched off."
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.flood_requests
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.flood.arn]
}

output "repository" {
  value = aws_ecr_repository.worker.repository_url
}

output "service_url" {
  description = "VITE_PDF_SERVICE_URL for the web app. Secret while the service is private."
  value = nonsensitive(
    "${trimsuffix(aws_lambda_function_url.api.function_url, "/")}${var.public ? "" : "/${random_password.access.result}"}"
  )
  sensitive = false
}

output "storage_url" {
  description = "VITE_PDF_STORAGE_URL for the web app."
  value       = "https://${aws_s3_bucket.files.bucket}.s3.${var.region}.amazonaws.com"
}
