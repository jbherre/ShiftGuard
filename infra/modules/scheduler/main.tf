# Writes to people: every few minutes about the requests that changed, and once a day about the
# exceptions that expire or became more dangerous.
variable "account_id" { type = string }
variable "region" { type = string }
variable "bundle_dir" { type = string }
variable "sender" { type = string }
variable "portal_origin" { type = string }
variable "requests_table_name" { type = string }
variable "requests_table_arn" { type = string }
variable "user_pool_id" { type = string }
variable "user_pool_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "alerts_topic_arn" { type = string }

locals {
  name = "shiftguard-scheduler"
}

data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = var.bundle_dir
  output_path = "${path.root}/.build/scheduler.zip"
}

# Nothing is sent until the person opens the link that AWS sends to this address.
resource "aws_sesv2_email_identity" "sender" {
  email_identity = var.sender
}

# What was already sent, so that nobody gets the same warning twice.
resource "aws_dynamodb_table" "notices" {
  #checkov:skip=CKV_AWS_28:Losing it only repeats an email
  name         = "shiftguard-notices"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
  server_side_encryption {
    enabled     = true
    kms_key_arn = var.kms_key_arn
  }
}

resource "aws_cloudwatch_log_group" "scheduler" {
  #checkov:skip=CKV_AWS_338:Operational logs; the decisions are in the audit table
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 30
  kms_key_id        = var.kms_key_arn
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

data "aws_iam_policy_document" "scheduler" {
  #checkov:skip=CKV_AWS_111:The only "*" is X-Ray, which has no resource-level permissions
  #checkov:skip=CKV_AWS_356:The only "*" is X-Ray, which has no resource-level permissions
  # It cannot change a request: it only reads them.
  statement {
    sid       = "ReadRequests"
    actions   = ["dynamodb:Scan"]
    resources = [var.requests_table_arn]
  }
  statement {
    sid       = "RememberNotices"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    resources = [aws_dynamodb_table.notices.arn]
  }
  # The addresses of who can approve. It cannot change users.
  statement {
    sid       = "FindApprovers"
    actions   = ["cognito-idp:ListUsersInGroup"]
    resources = [var.user_pool_arn]
  }
  # Any identity: in the SES sandbox, the address that receives is checked as one too.
  statement {
    sid       = "SendAsTheSender"
    actions   = ["ses:SendEmail"]
    resources = ["arn:aws:ses:${var.region}:${var.account_id}:identity/*"]
    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.sender]
    }
  }
  statement {
    sid       = "UseKey"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
  }
  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.scheduler.arn}:*"]
  }
  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "scheduler"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_lambda_function" "scheduler" {
  #checkov:skip=CKV_AWS_115:New accounts have 10 concurrent executions and none can be reserved
  #checkov:skip=CKV_AWS_116:The next day makes up for a failed run, and an alarm tells about it
  #checkov:skip=CKV_AWS_117:Only calls public AWS APIs; a VPC would add NAT cost and no protection
  #checkov:skip=CKV_AWS_272:Built and deployed by the same operator; code signing adds nothing yet
  function_name    = local.name
  description      = "Warns by email about the ShiftGuard exceptions that need a look"
  role             = aws_iam_role.scheduler.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle.output_path
  source_code_hash = data.archive_file.bundle.output_base64sha256
  timeout          = 300
  # The EPSS list is unpacked in memory.
  memory_size = 1024
  kms_key_arn = var.kms_key_arn

  environment {
    variables = {
      REQUESTS_TABLE = var.requests_table_name
      NOTICES_TABLE  = aws_dynamodb_table.notices.name
      PORTAL_ORIGIN  = var.portal_origin
      SENDER         = var.sender
      USER_POOL      = var.user_pool_id
    }
  }
  tracing_config {
    mode = "Active"
  }
  depends_on = [
    aws_iam_role_policy.scheduler,
    aws_cloudwatch_log_group.scheduler,
  ]
}

data "aws_iam_policy_document" "assume_schedule" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.account_id]
    }
  }
}

resource "aws_iam_role" "schedule" {
  name               = "${local.name}-daily"
  assume_role_policy = data.aws_iam_policy_document.assume_schedule.json
}

data "aws_iam_policy_document" "schedule" {
  statement {
    sid       = "StartTheLambda"
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.scheduler.arn]
  }
}

resource "aws_iam_role_policy" "schedule" {
  name   = "schedule"
  role   = aws_iam_role.schedule.id
  policy = data.aws_iam_policy_document.schedule.json
}

resource "aws_scheduler_schedule" "daily" {
  #checkov:skip=CKV_AWS_297:Carries no data, only the time of day
  name = "${local.name}-daily"
  # In UTC, like the last day of an exception.
  schedule_expression = "cron(0 13 * * ? *)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_lambda_function.scheduler.arn
    role_arn = aws_iam_role.schedule.arn
  }
}

# Not from the stream of the audit table: it already has the two readers that DynamoDB advises.
resource "aws_scheduler_schedule" "decisions" {
  #checkov:skip=CKV_AWS_297:Carries no data, only which job to run
  name                = "${local.name}-decisions"
  schedule_expression = "rate(10 minutes)"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = aws_lambda_function.scheduler.arn
    role_arn = aws_iam_role.schedule.arn
    input    = jsonencode({ job = "decisions" })
  }
}

resource "aws_cloudwatch_metric_alarm" "failed" {
  alarm_name          = "${local.name}-failed"
  alarm_description   = "Somebody was not warned about an exception, or KEV or EPSS could not be read."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.scheduler.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alerts_topic_arn]
}
