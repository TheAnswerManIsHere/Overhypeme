# When the app stops answering, AWS starts a Claude session and alerts David's
# phone. Neither goes through the app or GitHub, so both work with the app down.
# A load balancer with no copies of the app sends no reading at all, and AWS would go on
# judging by the last good one for minutes. So a missing reading counts as zero copies,
# and it takes two in a row, since one can simply be late.
resource "aws_cloudwatch_metric_alarm" "down" {
  alarm_name          = "${local.name}-down"
  alarm_description   = "The throwaway copy of the app is not answering."
  evaluation_periods  = 2
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  metric_query {
    id          = "up"
    expression  = "FILL(healthy, 0)"
    label       = "Healthy copies"
    return_data = true
  }
  metric_query {
    id = "healthy"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HealthyHostCount"
      dimensions  = { LoadBalancer = aws_lb.app.arn_suffix, TargetGroup = aws_lb_target_group.app["api"].arn_suffix }
      stat        = "Maximum"
      period      = 60
    }
  }
}

resource "aws_cloudwatch_event_rule" "alarm" {
  name = "${local.name}-alarm"
  event_pattern = jsonencode({
    source      = ["aws.cloudwatch"]
    detail-type = ["CloudWatch Alarm State Change"]
    resources   = [aws_cloudwatch_metric_alarm.down.arn]
    detail      = { state = { value = ["ALARM"] } }
  })
}

resource "aws_cloudwatch_event_target" "alarm" {
  rule = aws_cloudwatch_event_rule.alarm.name
  arn  = aws_lambda_function.alarm.arn
}

# Its values are put in by hand: claude_url and claude_token from the scheduled
# task that an alarm starts, pushover_token and pushover_user from Pushover.
resource "aws_secretsmanager_secret" "alarm" {
  name                    = "${local.name}/alarm"
  recovery_window_in_days = 0
}

data "archive_file" "alarm" {
  type        = "zip"
  source_file = "${path.module}/alarm.py"
  output_path = "${path.module}/.terraform/alarm.zip"
}

resource "aws_cloudwatch_log_group" "alarm" {
  name              = "/aws/lambda/${local.name}-alarm"
  retention_in_days = 7
}

resource "aws_iam_role" "alarm" {
  name = "${local.name}-alarm"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "alarm" {
  role = aws_iam_role.alarm.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.alarm.arn },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.alarm.arn}:*" },
    ]
  })
}

resource "aws_lambda_function" "alarm" {
  function_name    = "${local.name}-alarm"
  role             = aws_iam_role.alarm.arn
  runtime          = "python3.13"
  handler          = "alarm.handler"
  filename         = data.archive_file.alarm.output_path
  source_code_hash = data.archive_file.alarm.output_base64sha256
  timeout          = 90
  environment { variables = { SECRET = aws_secretsmanager_secret.alarm.name } }
  depends_on = [aws_cloudwatch_log_group.alarm]
}

resource "aws_lambda_permission" "alarm" {
  function_name = aws_lambda_function.alarm.function_name
  action        = "lambda:InvokeFunction"
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.alarm.arn
}
