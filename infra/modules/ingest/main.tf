# Lambda that turns each uploaded report into DynamoDB state and Security Hub findings.
variable "account_id" { type = string }
variable "region" { type = string }
variable "bundle_dir" { type = string }
variable "reports_bucket_name" { type = string }
variable "reports_bucket_arn" { type = string }
variable "scans_table_name" { type = string }
variable "scans_table_arn" { type = string }
variable "findings_table_name" { type = string }
variable "findings_table_arn" { type = string }
variable "pipelines_table_name" { type = string }
variable "pipelines_table_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "alerts_topic_arn" { type = string }

data "aws_partition" "current" {}

locals {
  name = "shiftguard-ingest"
}

data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = var.bundle_dir
  output_path = "${path.root}/.build/ingest.zip"
}

resource "aws_cloudwatch_log_group" "ingest" {
  #checkov:skip=CKV_AWS_338:30 days are enough to debug; findings live in DynamoDB and Security Hub
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 30
  kms_key_id        = var.kms_key_arn
}

# Events that still fail after Lambda's own retries.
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

resource "aws_iam_role" "ingest" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

data "aws_iam_policy_document" "ingest" {
  #checkov:skip=CKV_AWS_111:The only "*" is X-Ray, which has no resource-level permissions
  #checkov:skip=CKV_AWS_356:The only "*" is X-Ray, which has no resource-level permissions
  statement {
    sid       = "ReadReports"
    actions   = ["s3:GetObject"]
    resources = ["${var.reports_bucket_arn}/reports/*"]
  }
  statement {
    sid       = "ScanRecords"
    actions   = ["dynamodb:Query", "dynamodb:PutItem"]
    resources = [var.scans_table_arn]
  }
  statement {
    sid       = "PipelineState"
    actions   = ["dynamodb:PutItem"]
    resources = [var.pipelines_table_arn]
  }
  statement {
    sid       = "FindingState"
    actions   = ["dynamodb:Query", "dynamodb:BatchWriteItem"]
    resources = [var.findings_table_arn]
  }
  statement {
    sid       = "ImportFindings"
    actions   = ["securityhub:BatchImportFindings"]
    resources = ["arn:${data.aws_partition.current.partition}:securityhub:${var.region}:${var.account_id}:product/${var.account_id}/default"]
  }
  statement {
    sid       = "SetWorkflow"
    actions   = ["securityhub:BatchUpdateFindings"]
    resources = ["arn:${data.aws_partition.current.partition}:securityhub:${var.region}:${var.account_id}:hub/default"]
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
    resources = ["${aws_cloudwatch_log_group.ingest.arn}:*"]
  }
  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "ingest" {
  name   = "ingest"
  role   = aws_iam_role.ingest.id
  policy = data.aws_iam_policy_document.ingest.json
}

resource "aws_lambda_function" "ingest" {
  #checkov:skip=CKV_AWS_115:New accounts have 10 concurrent executions and none can be reserved
  #checkov:skip=CKV_AWS_116:Failures go to SQS through the on-failure destination below
  #checkov:skip=CKV_AWS_117:Only calls public AWS APIs; a VPC would add NAT cost and no protection
  #checkov:skip=CKV_AWS_272:Built and deployed by the same operator; code signing adds nothing yet
  function_name    = local.name
  description      = "Imports ShiftGuard reports into DynamoDB and Security Hub"
  role             = aws_iam_role.ingest.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle.output_path
  source_code_hash = data.archive_file.bundle.output_base64sha256
  timeout          = 300
  memory_size      = 1024
  kms_key_arn      = var.kms_key_arn

  environment {
    variables = {
      REPORTS_BUCKET  = var.reports_bucket_name
      SCANS_TABLE     = var.scans_table_name
      FINDINGS_TABLE  = var.findings_table_name
      PIPELINES_TABLE = var.pipelines_table_name
    }
  }
  tracing_config {
    mode = "Active"
  }
  depends_on = [aws_iam_role_policy.ingest, aws_cloudwatch_log_group.ingest]
}

resource "aws_lambda_function_event_invoke_config" "ingest" {
  function_name                = aws_lambda_function.ingest.function_name
  maximum_retry_attempts       = 2
  maximum_event_age_in_seconds = 3600
  destination_config {
    on_failure {
      destination = aws_sqs_queue.failures.arn
    }
  }
}

resource "aws_lambda_permission" "s3" {
  statement_id   = "AllowReportsBucket"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.ingest.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = var.reports_bucket_arn
  source_account = var.account_id
}

resource "aws_s3_bucket_notification" "reports" {
  bucket = var.reports_bucket_name
  lambda_function {
    lambda_function_arn = aws_lambda_function.ingest.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "reports/"
    filter_suffix       = "/shiftguard-report.json"
  }
  depends_on = [aws_lambda_permission.s3]
}

resource "aws_cloudwatch_metric_alarm" "failed" {
  alarm_name          = "${local.name}-failed"
  alarm_description   = "Reports that could not be processed. The portal and Security Hub do not show those scans."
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

output "failure_queue_url" { value = aws_sqs_queue.failures.url }
