# The throwaway copy of the app for the access proof
# (docs/plans/PLAN_AWS_HOSTING.md, Phase 0). Deleted when the proof is done.
# It runs in development mode, so the load balancer answers only requests
# carrying the key; it holds no real data.
terraform {
  required_version = ">= 1.11"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.75" }
    random  = { source = "hashicorp/random", version = "~> 3.9" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
  # The bucket name holds the account number, so it is passed at init.
  backend "s3" {
    key          = "proof.tfstate"
    region       = "us-east-2"
    use_lockfile = true
  }
}

provider "aws" {
  region = "us-east-2"
  default_tags { tags = { project = "overhype", purpose = "access-proof", overhype-data = "disposable" } }
}

variable "image" {
  description = "Image digest to run (sha256:...). Empty creates everything but the running app."
  type        = string
  default     = ""
}

locals {
  name  = "overhype-proof"
  ports = { api = 8080, web = 26169 }
}

data "aws_vpc" "default" { default = true }
data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

resource "aws_ecr_repository" "app" {
  name                 = local.name
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/${local.name}/app"
  retention_in_days = 7
}
