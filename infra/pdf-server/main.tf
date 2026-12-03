# Modulens with PDF input on one EC2 server, for private testing. Only your IP address can
# open it, and the server stops itself a while after every start. See README.md here.

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.23"
    }
    http = {
      source  = "hashicorp/http"
      version = "~> 3.4"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = "modulens-pdf-test" }
  }
}

variable "region" {
  type    = string
  default = "eu-north-1"
}

variable "instance_type" {
  description = "c7i-flex.large has 4 GB of memory. m7i-flex.large has 8 GB and costs a little more."
  type        = string
  default     = "c7i-flex.large"
}

variable "auto_stop_minutes" {
  description = "The server stops this many minutes after every start, busy or not."
  type        = number
  default     = 30

  validation {
    condition     = var.auto_stop_minutes >= 15 && var.auto_stop_minutes <= 240
    error_message = "Choose from 15 to 240 minutes."
  }
}

variable "branch" {
  description = "Branch of the public repository to build from."
  type        = string
  default     = "main"

  validation {
    condition     = can(regex("^[A-Za-z0-9._/-]+$", var.branch))
    error_message = "That is not a branch name."
  }
}

variable "my_ip" {
  description = "The only IPv4 address that may open the server. Leave empty to use your current one."
  type        = string
  default     = ""
}

data "http" "my_ip" {
  count = var.my_ip == "" ? 1 : 0
  url   = "https://checkip.amazonaws.com"
}

locals {
  my_ip = var.my_ip != "" ? var.my_ip : chomp(data.http.my_ip[0].response_body)
}

data "aws_ssm_parameter" "image" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

data "aws_vpc" "default" {
  default = true
}

resource "aws_security_group" "server" {
  name_prefix = "modulens-pdf-"
  description = "Modulens PDF test server, web access from one address"
  vpc_id      = data.aws_vpc.default.id
}

resource "aws_vpc_security_group_ingress_rule" "web" {
  security_group_id = aws_security_group.server.id
  description       = "The test web page, from your address only"
  cidr_ipv4         = "${local.my_ip}/32"
  from_port         = 80
  to_port           = 80
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.server.id
  description       = "Downloads of packages, code and models while building"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# Only for reading logs through Session Manager.
resource "aws_iam_role" "server" {
  name_prefix = "modulens-pdf-"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "server" {
  name_prefix = "modulens-pdf-"
  role        = aws_iam_role.server.name
}

resource "aws_instance" "server" {
  ami                         = nonsensitive(data.aws_ssm_parameter.image.value)
  instance_type               = var.instance_type
  iam_instance_profile        = aws_iam_instance_profile.server.name
  vpc_security_group_ids      = [aws_security_group.server.id]
  associate_public_ip_address = true

  # "stop" keeps the disk, so the next start does not build everything again.
  instance_initiated_shutdown_behavior = "stop"

  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    auto_stop_minutes = var.auto_stop_minutes
    branch            = var.branch
  })
  user_data_replace_on_change = true

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }

  tags = { Name = "modulens-pdf" }

  # A newer system image must not replace the server on the next apply.
  lifecycle {
    ignore_changes = [ami]
  }

  depends_on = [aws_vpc_security_group_egress_rule.all]
}

# The server stops itself. The next "terraform apply" starts it again.
resource "aws_ec2_instance_state" "server" {
  instance_id = aws_instance.server.id
  state       = "running"
}

# Read after the start, because the public address changes every time.
data "aws_instance" "started" {
  instance_id = aws_instance.server.id
  depends_on  = [aws_ec2_instance_state.server]
}

output "website" {
  description = "Ready some minutes after the first apply. Use http, not https."
  value       = "http://${data.aws_instance.started.public_ip}"
}

output "allowed_ip" {
  value = local.my_ip
}
