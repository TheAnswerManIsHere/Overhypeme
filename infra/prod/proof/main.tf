# Disposable resources shaped as production's will be, in the production account, for the
# access proof (docs/plans/PLAN_AWS_HOSTING.md, Phase 0). They hold made-up data, and the
# gated apply removes them when the proof is done.
terraform {
  required_version = ">= 1.11"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.75" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
  # The bucket name holds the account number, so it is passed at init.
  backend "s3" {
    key          = "production-proof.tfstate"
    region       = "us-east-2"
    use_lockfile = true
  }
}
provider "aws" {
  region = "us-east-2"
  default_tags { tags = { project = "overhype", purpose = "access-proof", overhype-data = "disposable" } }
}
variable "library" { type = string }
variable "removing" {
  description = "Set for the removal (remove.sh): takes the database's deletion protection off and stops new backups."
  type        = bool
  default     = false
}
variable "log_sink" {
  description = "The testing account's sink. Claude's everyday key reads the operator's and the app's logs there, uncopied."
  type        = string
  default     = ""
}

locals {
  name  = "overhype-disposable"
  image = "public.ecr.aws/docker/library/postgres:16-alpine"
}
data "aws_vpc" "default" { default = true }
data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

# The database, with AWS Backup running its backups as production's will be.
resource "aws_db_subnet_group" "db" {
  name       = local.name
  subnet_ids = data.aws_subnets.default.ids
}
resource "aws_security_group" "task" {
  name   = "${local.name}-task"
  vpc_id = data.aws_vpc.default.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_security_group" "db" {
  name   = "${local.name}-db"
  vpc_id = data.aws_vpc.default.id
}
resource "aws_vpc_security_group_ingress_rule" "task" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.task.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}
resource "aws_db_instance" "db" {
  identifier                          = local.name
  engine                              = "postgres"
  engine_version                      = "16"
  instance_class                      = "db.t4g.micro"
  allocated_storage                   = 20
  storage_type                        = "gp3"
  storage_encrypted                   = true
  db_name                             = "overhype"
  username                            = "overhype"
  manage_master_user_password         = true
  iam_database_authentication_enabled = true
  db_subnet_group_name                = aws_db_subnet_group.db.name
  vpc_security_group_ids              = [aws_security_group.db.id]
  publicly_accessible                 = false
  deletion_protection                 = !var.removing
  backup_retention_period             = 7
  copy_tags_to_snapshot               = true
  skip_final_snapshot                 = true
  auto_minor_version_upgrade          = false
  apply_immediately                   = true
  # AWS Backup owns these once it runs the backups.
  lifecycle { ignore_changes = [backup_retention_period, backup_window] }
}
resource "aws_db_snapshot" "db" {
  db_instance_identifier = aws_db_instance.db.identifier
  db_snapshot_identifier = "${local.name}-snapshot"
}
# Removed before the database, which AWS will not delete while AWS Backup holds its backups, and
# before the role, without which AWS Backup cannot delete them.
resource "aws_backup_vault" "db" {
  name          = local.name
  force_destroy = true
  depends_on    = [aws_db_instance.db, aws_iam_role_policy_attachment.backup]
}
resource "aws_iam_role" "backup" {
  name = "overhype-backup"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Principal = { Service = "backup.amazonaws.com" }, Action = "sts:AssumeRole" }
  ] })
}
resource "aws_iam_role_policy_attachment" "backup" {
  role       = aws_iam_role.backup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup"
}
resource "aws_backup_plan" "db" {
  name = local.name
  rule {
    rule_name                = "continuous"
    target_vault_name        = aws_backup_vault.db.name
    schedule                 = "cron(0 * * * ? *)"
    start_window             = 60
    completion_window        = 180
    enable_continuous_backup = true
    lifecycle { delete_after = 7 }
  }
}
resource "aws_backup_selection" "db" {
  count        = var.removing ? 0 : 1
  name         = local.name
  plan_id      = aws_backup_plan.db.id
  iam_role_arn = aws_iam_role.backup.arn
  resources    = [aws_db_instance.db.arn]
}

# A backup file and a secret, to be refused.
data "aws_caller_identity" "here" {}
resource "aws_s3_bucket" "backup" {
  bucket        = "${local.name}-${data.aws_caller_identity.here.account_id}"
  force_destroy = true
}
resource "aws_s3_object" "backup" {
  bucket  = aws_s3_bucket.backup.id
  key     = "backup.txt"
  content = "made up"
}
resource "aws_secretsmanager_secret" "example" {
  name                    = "${local.name}/example"
  recovery_window_in_days = 0
}
resource "aws_secretsmanager_secret_version" "example" {
  secret_id     = aws_secretsmanager_secret.example.id
  secret_string = "made up"
}

# The app: two releases of a container that only waits. No shell can be opened in it.
data "aws_iam_policy_document" "tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "start" {
  name               = "${local.name}-start"
  assume_role_policy = data.aws_iam_policy_document.tasks.json
}
resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "start" {
  role = aws_iam_role.start.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_db_instance.db.master_user_secret[0].secret_arn }
  ] })
}
resource "aws_iam_role" "app" {
  name               = "overhype-app-disposable"
  assume_role_policy = data.aws_iam_policy_document.tasks.json
}
resource "aws_cloudwatch_log_group" "app" {
  name              = "/${local.name}/app"
  retention_in_days = 7
}
resource "aws_ecs_cluster" "app" { name = local.name }

locals {
  tasks = {
    release-1 = { command = ["sleep", "infinity"], environment = [], secrets = [] }
    release-2 = { command = ["sleep", "infinity"], environment = [], secrets = [] }
    # Stands in for the release's migration step: makes the views and the login that reads them.
    migrate = {
      command = ["psql", "-v", "ON_ERROR_STOP=1", "-c", file("${path.module}/diagnostics.sql")]
      environment = [for k, v in { PGHOST = aws_db_instance.db.address, PGUSER = "overhype", PGDATABASE = "overhype", PGSSLMODE = "require" } :
      { name = k, value = v }]
      secrets = [{ name = "PGPASSWORD", valueFrom = "${aws_db_instance.db.master_user_secret[0].secret_arn}:password::" }]
    }
  }
}
resource "aws_ecs_task_definition" "app" {
  for_each                 = local.tasks
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.start.arn
  task_role_arn            = aws_iam_role.app.arn
  container_definitions = jsonencode([merge(each.value, {
    name      = "app"
    image     = local.image
    essential = true
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = "us-east-2"
        awslogs-stream-prefix = each.key
      }
    }
  })])
}
resource "aws_ecs_service" "app" {
  name                   = "app"
  cluster                = aws_ecs_cluster.app.id
  task_definition        = aws_ecs_task_definition.app["release-2"].arn
  desired_count          = 1
  launch_type            = "FARGATE"
  enable_execute_command = false
  network_configuration {
    subnets          = data.aws_subnets.default.ids
    security_groups  = [aws_security_group.task.id]
    assign_public_ip = true
  }
  # The operator changes these between releases.
  lifecycle { ignore_changes = [desired_count] }
}
resource "aws_ssm_parameter" "release" {
  name  = "/${local.name}/release"
  type  = "String"
  value = jsonencode({ rollback_to = aws_ecs_task_definition.app["release-1"].arn })
}

module "operator" {
  source         = "../operator"
  name           = "overhype-operator"
  repository     = "TheAnswerManIsHere/Overhypeme"
  cluster        = aws_ecs_cluster.app.name
  service        = aws_ecs_service.app.arn
  service_roles  = [aws_iam_role.start.arn, aws_iam_role.app.arn]
  release_record = { name = aws_ssm_parameter.release.name, arn = aws_ssm_parameter.release.arn }
  max_count      = 2
  database = {
    identifier     = aws_db_instance.db.identifier
    arn            = aws_db_instance.db.arn
    db_name        = aws_db_instance.db.db_name
    subnet_group   = aws_db_subnet_group.db.name
    security_group = aws_security_group.db.id
  }
  scratch_class = "db.t4g.micro"
  restore_check = "SELECT members FROM diagnostics.member_counts"
  network       = { vpc = data.aws_vpc.default.id, cidr = data.aws_vpc.default.cidr_block, subnets = data.aws_subnets.default.ids }
  library       = var.library
}

resource "aws_oam_link" "logs" {
  count           = var.log_sink == "" ? 0 : 1
  label_template  = "production"
  resource_types  = ["AWS::Logs::LogGroup", "AWS::CloudWatch::Metric"]
  sink_identifier = var.log_sink
  link_configuration {
    log_group_configuration {
      filter = "LogGroupName = '/aws/lambda/overhype-operator' OR LogGroupName LIKE '/overhype-disposable/%'"
    }
  }
}

# What the workflow needs to run the migrate task.
output "migrate" {
  value = jsonencode({
    cluster        = aws_ecs_cluster.app.name
    taskDefinition = aws_ecs_task_definition.app["migrate"].arn
    launchType     = "FARGATE"
    networkConfiguration = { awsvpcConfiguration = {
      subnets        = data.aws_subnets.default.ids
      securityGroups = [aws_security_group.task.id]
      assignPublicIp = "ENABLED"
    } }
  })
  sensitive = true # it holds the account number, and the workflow's log is public
}
