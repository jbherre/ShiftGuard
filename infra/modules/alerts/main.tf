# Tells a person when an alarm goes off or the account spends more than expected.
variable "account_id" { type = string }
variable "email" { type = string }
variable "monthly_budget_usd" { type = number }

locals {
  name    = "shiftguard-alerts"
  enabled = var.email != ""
}

resource "aws_sns_topic" "alerts" {
  #checkov:skip=CKV_AWS_26:Carries only the name and state of an alarm; encrypting it needs a key that CloudWatch may use
  name = local.name
}

data "aws_iam_policy_document" "topic" {
  statement {
    sid       = "AlarmsOfThisAccount"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.account_id]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.topic.json
}

# Nothing arrives until the person opens the link that AWS sends to this address.
resource "aws_sns_topic_subscription" "email" {
  count     = local.enabled ? 1 : 0
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.email
}

# The whole account: a cost that ShiftGuard causes in another service counts too.
resource "aws_budgets_budget" "monthly" {
  count        = local.enabled ? 1 : 0
  name         = "shiftguard-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    notification_type          = "ACTUAL"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    subscriber_email_addresses = [var.email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    notification_type          = "FORECASTED"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    subscriber_email_addresses = [var.email]
  }
}

output "topic_arn" { value = aws_sns_topic.alerts.arn }
