# Lets one Azure DevOps service connection write reports, with temporary credentials only.
variable "organization" { type = string }
variable "organization_id" { type = string }
variable "project" { type = string }
variable "service_connection" { type = string }
variable "reports_bucket_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "region" { type = string }

locals {
  issuer        = "vstoken.dev.azure.com/${var.organization_id}"
  audience      = "api://AzureADTokenExchange"
  report_prefix = "reports/${var.organization}/${var.project}/"
}

resource "aws_iam_openid_connect_provider" "azure_devops" {
  url            = "https://${local.issuer}"
  client_id_list = [local.audience]
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.azure_devops.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.issuer}:aud"
      values   = [local.audience]
    }
    # Exactly one service connection: no wildcards.
    condition {
      test     = "StringEquals"
      variable = "${local.issuer}:sub"
      values   = ["sc://${var.organization}/${var.project}/${var.service_connection}"]
    }
  }
}

resource "aws_iam_role" "pipeline" {
  name                 = "shiftguard-pipeline"
  description          = "Azure Pipelines uploads ShiftGuard reports (OIDC, write only)"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "upload" {
  statement {
    sid       = "WriteOwnReports"
    actions   = ["s3:PutObject"]
    resources = ["${var.reports_bucket_arn}/${local.report_prefix}*"]
  }
  statement {
    sid       = "EncryptThroughS3"
    actions   = ["kms:GenerateDataKey"]
    resources = [var.kms_key_arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["s3.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "upload" {
  name   = "upload-reports"
  role   = aws_iam_role.pipeline.id
  policy = data.aws_iam_policy_document.upload.json
}

output "role_arn" { value = aws_iam_role.pipeline.arn }
output "report_prefix" { value = local.report_prefix }
