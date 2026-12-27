# Tamper-evident copy of the audit table: every change of its stream becomes an object that
# nobody can replace or delete while Object Lock retains it.
variable "account_id" { type = string }
variable "region" { type = string }
variable "bundle_dir" { type = string }
variable "audit_table_stream_arn" { type = string }
variable "audit_retention_days" { type = number }
variable "kms_key_arn" { type = string }
variable "alerts_topic_arn" { type = string }

locals {
  name = "shiftguard-audit"
}

resource "aws_s3_bucket" "audit" {
  #checkov:skip=CKV_AWS_18:Access logs would need a second bucket; the Lambda is the only writer
  #checkov:skip=CKV_AWS_144:Second copy of a table that has deletion protection and PITR
  #checkov:skip=CKV2_AWS_61:Nothing expires on its own: deleting evidence is a decision of a person
  #checkov:skip=CKV2_AWS_62:Nothing consumes these objects; they are read by a person in an audit
  # No force_destroy: destroy must fail rather than delete the evidence.
  bucket              = "${local.name}-${var.account_id}-${var.region}"
  object_lock_enabled = true
}

resource "aws_s3_bucket_versioning" "audit" {
  bucket = aws_s3_bucket.audit.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_object_lock_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id
  rule {
    default_retention {
      # Only a principal with s3:BypassGovernanceRetention can shorten it; no ShiftGuard role has it.
      mode = "GOVERNANCE"
      days = var.audit_retention_days
    }
  }
  depends_on = [aws_s3_bucket_versioning.audit]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_ownership_controls" "audit" {
  bucket = aws_s3_bucket.audit.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "audit" {
  bucket                  = aws_s3_bucket.audit.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

data "aws_iam_policy_document" "tls_only" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.audit.arn, "${aws_s3_bucket.audit.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "audit" {
  bucket     = aws_s3_bucket.audit.id
  policy     = data.aws_iam_policy_document.tls_only.json
  depends_on = [aws_s3_bucket_public_access_block.audit]
}

data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = var.bundle_dir
  output_path = "${path.root}/.build/audit.zip"
}

resource "aws_cloudwatch_log_group" "audit" {
  #checkov:skip=CKV_AWS_338:Operational logs; the evidence itself is in the bucket
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 30
  kms_key_id        = var.kms_key_arn
}

# Batches that were given up. A message only has their position in the stream, which keeps
# the records for 24 hours in total.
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

resource "aws_iam_role" "audit" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

data "aws_iam_policy_document" "audit" {
  #checkov:skip=CKV_AWS_111:The only "*" is X-Ray, which has no resource-level permissions
  #checkov:skip=CKV_AWS_356:The only "*" is X-Ray, which has no resource-level permissions
  statement {
    sid       = "ReadStream"
    actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"]
    resources = [var.audit_table_stream_arn]
  }
  statement {
    sid       = "WriteEvidence"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.audit.arn}/requests/*"]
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
    resources = ["${aws_cloudwatch_log_group.audit.arn}:*"]
  }
  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "audit" {
  name   = "audit"
  role   = aws_iam_role.audit.id
  policy = data.aws_iam_policy_document.audit.json
}

resource "aws_lambda_function" "audit" {
  #checkov:skip=CKV_AWS_115:New accounts have 10 concurrent executions and none can be reserved
  #checkov:skip=CKV_AWS_116:Failures go to SQS through the on-failure destination below
  #checkov:skip=CKV_AWS_117:Only calls public AWS APIs; a VPC would add NAT cost and no protection
  #checkov:skip=CKV_AWS_272:Built and deployed by the same operator; code signing adds nothing yet
  function_name    = local.name
  description      = "Copies the ShiftGuard audit table to a bucket with Object Lock"
  role             = aws_iam_role.audit.arn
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
      AUDIT_BUCKET = aws_s3_bucket.audit.id
    }
  }
  tracing_config {
    mode = "Active"
  }
  # Without the default retention in place, the first objects would be unprotected.
  depends_on = [
    aws_iam_role_policy.audit,
    aws_cloudwatch_log_group.audit,
    aws_s3_bucket_object_lock_configuration.audit,
    aws_s3_bucket_server_side_encryption_configuration.audit,
  ]
}

resource "aws_lambda_event_source_mapping" "audit" {
  event_source_arn        = var.audit_table_stream_arn
  function_name           = aws_lambda_function.audit.arn
  starting_position       = "TRIM_HORIZON"
  batch_size              = 100
  function_response_types = ["ReportBatchItemFailures"]
  # Isolates a record that always fails from the rest of its batch.
  bisect_batch_on_function_error = true
  # The age is the real limit: it outlasts an outage of hours and leaves 12 hours to recover
  # from the stream what reaches the queue.
  maximum_retry_attempts        = 10000
  maximum_record_age_in_seconds = 43200
  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.failures.arn
    }
  }
}

# Both should stay at zero for ever: something here needs a person the same day.
resource "aws_cloudwatch_metric_alarm" "not_copied" {
  alarm_name          = "${local.name}-not-copied"
  alarm_description   = "Audit records without their protected copy. The stream forgets them 24 hours after they were written."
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

resource "aws_cloudwatch_log_metric_filter" "changed" {
  name           = "${local.name}-changed"
  log_group_name = aws_cloudwatch_log_group.audit.name
  pattern        = "\"audit record changed\""
  metric_transformation {
    namespace = "ShiftGuard"
    name      = "AuditRecordsChanged"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "changed" {
  alarm_name          = "${local.name}-changed"
  alarm_description   = "Someone replaced or deleted an audit record. The bucket keeps the original."
  namespace           = "ShiftGuard"
  metric_name         = "AuditRecordsChanged"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alerts_topic_arn]
}

output "bucket_name" { value = aws_s3_bucket.audit.id }
output "failure_queue_url" { value = aws_sqs_queue.failures.url }
