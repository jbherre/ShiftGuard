# Backend of the portal: one Lambda behind a function URL that only CloudFront can call.
variable "account_id" { type = string }
variable "region" { type = string }
variable "bundle_dir" { type = string }
variable "config_parameter" { type = string }
variable "kms_key_arn" { type = string }
variable "tables" {
  type = object({
    sessions  = object({ name = string, arn = string })
    pipelines = object({ name = string, arn = string })
    scans     = object({ name = string, arn = string })
    findings  = object({ name = string, arn = string })
    requests  = object({ name = string, arn = string })
    audit     = object({ name = string, arn = string })
  })
}

data "aws_partition" "current" {}

locals {
  name = "shiftguard-api"
}

data "archive_file" "bundle" {
  type        = "zip"
  source_dir  = var.bundle_dir
  output_path = "${path.root}/.build/api.zip"
}

resource "aws_cloudwatch_log_group" "api" {
  #checkov:skip=CKV_AWS_338:Operational logs; the audit trail of decisions is stored apart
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

resource "aws_iam_role" "api" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

data "aws_iam_policy_document" "api" {
  #checkov:skip=CKV_AWS_111:The only "*" is X-Ray, which has no resource-level permissions
  #checkov:skip=CKV_AWS_356:The only "*" is X-Ray, which has no resource-level permissions
  statement {
    sid       = "Sessions"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
    resources = [var.tables.sessions.arn]
  }
  # Findings, scans and pipelines are read-only here: only the ingest Lambda writes them.
  statement {
    sid       = "ListPipelines"
    actions   = ["dynamodb:Scan"]
    resources = [var.tables.pipelines.arn]
  }
  statement {
    sid       = "ReadPosture"
    actions   = ["dynamodb:Query", "dynamodb:GetItem"]
    resources = [var.tables.scans.arn, var.tables.findings.arn]
  }
  statement {
    sid       = "ManageRequests"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Scan"]
    resources = [var.tables.requests.arn]
  }
  # No update or delete, and no access to the bucket of modules/audit that keeps the evidence.
  statement {
    sid       = "AppendAudit"
    actions   = ["dynamodb:PutItem", "dynamodb:Query"]
    resources = [var.tables.audit.arn, "${var.tables.audit.arn}/index/by-date"]
  }
  statement {
    sid       = "ReadConfig"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:${data.aws_partition.current.partition}:ssm:${var.region}:${var.account_id}:parameter${var.config_parameter}"]
  }
  statement {
    sid       = "UseKey"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
  }
  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "api"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_lambda_function" "api" {
  #checkov:skip=CKV_AWS_115:New accounts have 10 concurrent executions and none can be reserved
  #checkov:skip=CKV_AWS_116:Synchronous only: errors go back to the caller, there is nothing to queue
  #checkov:skip=CKV_AWS_117:Only calls public AWS APIs; a VPC would add NAT cost and no protection
  #checkov:skip=CKV_AWS_272:Built and deployed by the same operator; code signing adds nothing yet
  function_name    = local.name
  description      = "Backend of the ShiftGuard portal"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle.output_path
  source_code_hash = data.archive_file.bundle.output_base64sha256
  timeout          = 15
  memory_size      = 1024
  kms_key_arn      = var.kms_key_arn

  environment {
    variables = {
      SESSIONS_TABLE   = var.tables.sessions.name
      PIPELINES_TABLE  = var.tables.pipelines.name
      SCANS_TABLE      = var.tables.scans.name
      FINDINGS_TABLE   = var.tables.findings.name
      REQUESTS_TABLE   = var.tables.requests.name
      AUDIT_TABLE      = var.tables.audit.name
      CONFIG_PARAMETER = var.config_parameter
    }
  }
  tracing_config {
    mode = "Active"
  }
  depends_on = [aws_iam_role_policy.api, aws_cloudwatch_log_group.api]
}

resource "aws_lambda_function_url" "api" {
  function_name = aws_lambda_function.api.function_name
  # Unsigned calls are refused by AWS before reaching the code. modules/portal grants
  # permission to its distribution only.
  authorization_type = "AWS_IAM"
}

output "function_name" { value = aws_lambda_function.api.function_name }
output "function_url" { value = aws_lambda_function_url.api.function_url }
