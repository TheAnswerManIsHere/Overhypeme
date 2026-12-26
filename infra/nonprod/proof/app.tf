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
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.database_url.arn }
  ] })
}
# What the app itself may do: open the shell, and nothing else.
resource "aws_iam_role" "app" {
  name               = "${local.name}-app"
  assume_role_policy = data.aws_iam_policy_document.tasks.json
}
resource "aws_iam_role_policy" "shell" {
  role = aws_iam_role.app.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow"
    Action   = ["ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel", "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"]
    Resource = "*"
  }] })
}

resource "aws_ecs_cluster" "app" { name = local.name }

locals {
  containers = {
    api = {
      command = ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
      # One process doing every role's work. Development permits the app's stand-ins for storage and AI;
      # naming each one selects it.
      # Stored files last as long as the task. Stripe stays unconfigured, so payments do not work here:
      # its stand-in needs a mark on the database that RDS lets nobody set.
      env = {
        APP_ENVIRONMENT            = "development"
        NODE_ENV                   = "development"
        CRON_SECRET                = random_password.cron.result
        STORAGE_BACKEND            = "local-double"
        STORAGE_DOUBLE_DIR         = "/tmp/storage"
        PRIVATE_OBJECT_DIR         = "/proof/private"
        PUBLIC_OBJECT_SEARCH_PATHS = "/proof/public"
        AI_BACKEND                 = "recorded-double"
        AI_RECORDINGS_DIR          = "/app/artifacts/api-server/src/lib/aiDouble/recordings"
      }
      secrets = [{ name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn }]
    }
    web = { command = ["node", "artifacts/overhype-me/server/serve.mjs"], env = { APP_ENVIRONMENT = "development" }, secrets = [] }
  }
}
resource "random_password" "cron" {
  length  = 40
  special = false
}

resource "aws_ecs_task_definition" "app" {
  count                    = var.image == "" ? 0 : 1
  family                   = local.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 3072
  execution_role_arn       = aws_iam_role.start.arn
  task_role_arn            = aws_iam_role.app.arn
  # Old versions stay registered: rolling back means running one again.
  skip_destroy = true
  container_definitions = jsonencode([for name, c in local.containers : {
    name         = name
    image        = "${aws_ecr_repository.app.repository_url}@${var.image}"
    essential    = true
    command      = c.command
    environment  = [for k, v in merge(c.env, { PORT = tostring(local.ports[name]) }) : { name = k, value = v }]
    secrets      = c.secrets
    portMappings = [{ containerPort = local.ports[name] }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = "us-east-2"
        awslogs-stream-prefix = "ecs"
      }
    }
  }])
  depends_on = [aws_secretsmanager_secret_version.database_url]
}

resource "aws_ecs_service" "app" {
  count                             = var.image == "" ? 0 : 1
  name                              = "app"
  cluster                           = aws_ecs_cluster.app.id
  task_definition                   = aws_ecs_task_definition.app[0].arn
  desired_count                     = 1
  launch_type                       = "FARGATE"
  enable_execute_command            = true
  health_check_grace_period_seconds = 180
  wait_for_steady_state             = true
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = data.aws_subnets.default.ids
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }
  dynamic "load_balancer" {
    for_each = local.ports
    content {
      target_group_arn = aws_lb_target_group.app[load_balancer.key].arn
      container_name   = load_balancer.key
      container_port   = load_balancer.value
    }
  }
  depends_on = [aws_lb_listener_rule.app, aws_iam_role_policy.start, aws_iam_role_policy_attachment.start]
}
