# The production operator (docs/plans/PLAN_AWS_HOSTING.md, Authority): one function with a
# fixed menu, the function it queries the database through, and the role that may start it.
# All three change only through the apply David approves.
terraform {
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.75" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
}

variable "name" { type = string }
variable "repository" { type = string }
variable "cluster" { type = string }
variable "service" { type = string }
variable "service_roles" {
  description = "The roles the service's tasks run as. Rolling back starts tasks, so the operator hands these over."
  type        = list(string)
}
variable "release_record" {
  description = "The SSM parameter an approved release writes: {\"rollback_to\": a task definition, or \"\"}."
  type        = object({ name = string, arn = string })
}
variable "max_count" { type = number }
variable "database" {
  type = object({ identifier = string, arn = string, db_name = string, subnet_group = string, security_group = string })
}
variable "scratch_class" { type = string }
variable "restore_check" {
  description = "The query that shows a restored copy is whole. It returns counts, never rows of members' data."
  type        = string
}
variable "network" { type = object({ vpc = string, cidr = string, subnets = list(string) }) }
variable "library" {
  description = "The folder holding query.py and its installed library (infra/prod/operator/build.sh)."
  type        = string
}

data "aws_caller_identity" "here" {}
data "aws_region" "here" {}
data "aws_partition" "here" {}

locals {
  scratch     = "${var.name}-scratch"
  account     = data.aws_caller_identity.here.account_id
  rds         = "arn:${data.aws_partition.here.partition}:rds:${data.aws_region.here.region}:${local.account}"
  scratch_arn = "${local.rds}:db:${local.scratch}"
}

data "aws_iam_policy_document" "lambda" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# Beside the database: reaches it and the scratch copy, and nothing else.
resource "aws_security_group" "query" {
  name   = "${var.name}-query"
  vpc_id = var.network.vpc
  egress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [var.network.cidr]
  }
}
resource "aws_vpc_security_group_ingress_rule" "database" {
  security_group_id            = var.database.security_group
  referenced_security_group_id = aws_security_group.query.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}
# The scratch copy answers the query function alone. No app can reach it, so nothing in it is acted on.
resource "aws_security_group" "scratch" {
  name   = local.scratch
  vpc_id = var.network.vpc
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.query.id]
  }
}

resource "aws_iam_role" "query" {
  name               = "${var.name}-query"
  assume_role_policy = data.aws_iam_policy_document.lambda.json
}
resource "aws_iam_role_policy_attachment" "query" {
  role       = aws_iam_role.query.name
  policy_arn = "arn:${data.aws_partition.here.partition}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}
resource "aws_iam_role_policy" "query" {
  role = aws_iam_role.query.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow"
    Action   = "rds-db:connect"
    Resource = "arn:${data.aws_partition.here.partition}:rds-db:${data.aws_region.here.region}:${local.account}:dbuser:*/overhype_diagnostics"
  }] })
}
data "archive_file" "query" {
  type        = "zip"
  source_dir  = var.library
  output_path = "${var.library}.zip"
}
resource "aws_lambda_function" "query" {
  function_name    = "${var.name}-query"
  role             = aws_iam_role.query.arn
  runtime          = "python3.13"
  handler          = "query.handler"
  filename         = data.archive_file.query.output_path
  source_code_hash = data.archive_file.query.output_base64sha256
  timeout          = 60
  memory_size      = 256
  environment { variables = { DATABASE_NAME = var.database.db_name } }
  vpc_config {
    subnet_ids         = var.network.subnets
    security_group_ids = [aws_security_group.query.id]
  }
  depends_on = [aws_iam_role_policy_attachment.query]
}

resource "aws_cloudwatch_log_group" "operator" {
  name              = "/aws/lambda/${var.name}"
  retention_in_days = 30
}
resource "aws_iam_role" "operator" {
  name               = var.name
  assume_role_policy = data.aws_iam_policy_document.lambda.json
}
resource "aws_iam_role_policy" "operator" {
  role = aws_iam_role.operator.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "Log", Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.operator.arn}:*" },
    { Sid = "RestartResizeRollBack", Effect = "Allow", Action = "ecs:UpdateService", Resource = var.service },
    { Sid = "RollBackKeepsTheAppsRoles", Effect = "Allow", Action = "iam:PassRole", Resource = var.service_roles },
    { Sid = "ReadTheReleaseRecord", Effect = "Allow", Action = "ssm:GetParameter", Resource = var.release_record.arn },
    { Sid = "Query", Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.query.arn },
    { Sid = "FindTheDatabase", Effect = "Allow", Action = "rds:DescribeDBInstances", Resource = "*" },
    {
      Sid    = "RestoreIntoScratch"
      Effect = "Allow"
      Action = "rds:RestoreDBInstanceToPointInTime"
      # AWS checks everything the restore names: the source, the copy, and the settings it uses.
      Resource = [var.database.arn, local.scratch_arn, "${local.rds}:subgrp:${var.database.subnet_group}", "${local.rds}:og:*", "${local.rds}:pg:*"]
    },
    {
      Sid       = "LabelScratchDisposable"
      Effect    = "Allow"
      Action    = "rds:AddTagsToResource"
      Resource  = local.scratch_arn
      Condition = { StringEquals = { "aws:RequestTag/overhype-data" = "disposable" } }
    },
    { Sid = "RemoveScratch", Effect = "Allow", Action = "rds:DeleteDBInstance", Resource = local.scratch_arn },
  ] })
}
data "archive_file" "operator" {
  type        = "zip"
  source_file = "${path.module}/menu.py"
  output_path = "${var.library}-operator.zip"
}
resource "aws_lambda_function" "operator" {
  function_name    = var.name
  role             = aws_iam_role.operator.arn
  runtime          = "python3.13"
  handler          = "menu.handler"
  filename         = data.archive_file.operator.output_path
  source_code_hash = data.archive_file.operator.output_base64sha256
  timeout          = 90
  environment {
    variables = {
      CLUSTER                = var.cluster
      SERVICE                = var.service
      DATABASE               = var.database.identifier
      SCRATCH                = local.scratch
      SCRATCH_CLASS          = var.scratch_class
      SCRATCH_SECURITY_GROUP = aws_security_group.scratch.id
      SUBNET_GROUP           = var.database.subnet_group
      RESTORE_CHECK          = var.restore_check
      RELEASE                = var.release_record.name
      MAX_COUNT              = var.max_count
      ANSWERS                = aws_cloudwatch_log_group.operator.name
      QUERY                  = aws_lambda_function.query.function_name
    }
  }
  depends_on = [aws_cloudwatch_log_group.operator]
}
# What Claude's workflows hold in production: the right to ask the operator, and nothing else.
resource "aws_iam_role" "ask" {
  name = "${var.name}-ask"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow"
    Principal = { Federated = "arn:${data.aws_partition.here.partition}:iam::${local.account}:oidc-provider/token.actions.githubusercontent.com" }
    Action    = "sts:AssumeRoleWithWebIdentity"
    Condition = { StringEquals = {
      "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
      "token.actions.githubusercontent.com:sub" = "repo:${var.repository}:environment:operate"
    } }
  }] })
}
resource "aws_iam_role_policy" "ask" {
  role = aws_iam_role.ask.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.operator.arn }
  ] })
}
