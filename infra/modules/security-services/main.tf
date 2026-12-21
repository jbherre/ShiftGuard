variable "account_id" { type = string }
variable "manage_security_hub" { type = bool }
variable "enable_inspector" { type = bool }

# Receives ShiftGuard findings. The default standards are off: their checks are billed and
# ShiftGuard does not need them.
resource "aws_securityhub_account" "this" {
  count                    = var.manage_security_hub ? 1 : 0
  enable_default_standards = false
}

resource "aws_inspector2_enabler" "ecr" {
  count          = var.enable_inspector ? 1 : 0
  account_ids    = [var.account_id]
  resource_types = ["ECR"]
}
