# Publishes each approved exception where the pipelines of its repository can read it. The bucket
# has no write path for them: what a pipeline applies comes from the audited decisions.
variable "bundle_dir" { type = string }
variable "audit_table_stream_arn" { type = string }
variable "reports_bucket_name" { type = string }
variable "reports_bucket_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "alerts_topic_arn" { type = string }

locals {
  name = "shiftguard-registry"
}

data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = var.bundle_dir
  output_path = "${path.root}/.build/registry.zip"
}

resource "aws_cloudwatch_log_group" "registry" {
  #checkov:skip=CKV_AWS_338:Operational logs; the decisions are in the audit table
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 30
  kms_key_id        = var.kms_key_arn
}

# Batches that were given up: a revocation may be missing, so an exception may still apply.
resource "aws_sqs_queue" "failures" {
  name                      = "${local.name}-failures"
  message_retention_seconds = 1209600
  kms_master_key_id         = var.kms_key_arn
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

resource "aws_iam_role" "registry" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

data "aws_iam_policy_document" "registry" {
  #checkov:skip=CKV_AWS_111:The only "*" is X-Ray, which has no resource-level permissions
  #checkov:skip=CKV_AWS_356:The only "*" is X-Ray, which has no resource-level permissions
  statement {
    sid       = "ReadStream"
    actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"]
    resources = [var.audit_table_stream_arn]
  }
  # Never deletes: a revoked exception stays as a mark, so that a late event cannot revive it.
  statement {
    sid       = "WriteRegistry"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${var.reports_bucket_arn}/registry/*"]
  }
  # Without it, S3 answers 403 instead of 404 for what is not there yet.
  statement {
    sid       = "TellMissingObjects"
    actions   = ["s3:ListBucket"]
    resources = [var.reports_bucket_arn]
  }
  statement {
    sid       = "UseKey"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
  }
  statement {
    sid       = "ReportFailures"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.failures.arn]
  }
  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.registry.arn}:*"]
  }
  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "registry" {
  name   = "registry"
  role   = aws_iam_role.registry.id
  policy = data.aws_iam_policy_document.registry.json
}

resource "aws_lambda_function" "registry" {
  #checkov:skip=CKV_AWS_115:New accounts have 10 concurrent executions and none can be reserved
  #checkov:skip=CKV_AWS_116:Failures go to SQS through the on-failure destination below
  #checkov:skip=CKV_AWS_117:Only calls public AWS APIs; a VPC would add NAT cost and no protection
  #checkov:skip=CKV_AWS_272:Built and deployed by the same operator; code signing adds nothing yet
  function_name    = local.name
  description      = "Publishes the approved ShiftGuard exceptions for the pipelines"
  role             = aws_iam_role.registry.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle.output_path
  source_code_hash = data.archive_file.bundle.output_base64sha256
  timeout          = 60
  memory_size      = 512
  kms_key_arn      = var.kms_key_arn

  environment {
    variables = {
      REPORTS_BUCKET = var.reports_bucket_name
    }
  }
  tracing_config {
    mode = "Active"
  }
  depends_on = [
    aws_iam_role_policy.registry,
    aws_cloudwatch_log_group.registry,
  ]
}

resource "aws_lambda_event_source_mapping" "registry" {
  event_source_arn        = var.audit_table_stream_arn
  function_name           = aws_lambda_function.registry.arn
  starting_position       = "TRIM_HORIZON"
  batch_size              = 100
  function_response_types = ["ReportBatchItemFailures"]
  # Isolates a record that always fails from the rest of its batch.
  bisect_batch_on_function_error = true
  # The same limits as modules/audit: an outage of hours, and 12 more to recover the events.
  maximum_retry_attempts        = 10000
  maximum_record_age_in_seconds = 43200
  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.failures.arn
    }
  }
}

# Both should stay at zero: the pipelines could be applying something that was revoked.
resource "aws_cloudwatch_metric_alarm" "not_updated" {
  alarm_name          = "${local.name}-not-updated"
  alarm_description   = "Decisions that did not reach the pipelines. A revoked exception may still be applied."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.failures.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alerts_topic_arn]
}

resource "aws_cloudwatch_log_metric_filter" "refused" {
  name           = "${local.name}-refused"
  log_group_name = aws_cloudwatch_log_group.registry.name
  pattern        = "\"exception not published\""
  metric_transformation {
    namespace = "ShiftGuard"
    name      = "ExceptionsNotPublished"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "refused" {
  alarm_name          = "${local.name}-refused"
  alarm_description   = "A decision that could not be read, so the pipelines do not know it."
  namespace           = "ShiftGuard"
  metric_name         = "ExceptionsNotPublished"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alerts_topic_arn]
}

output "failure_queue_url" { value = aws_sqs_queue.failures.url }
