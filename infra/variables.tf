variable "region" {
  description = "AWS region for every resource."
  type        = string
  default     = "us-east-1"
}

variable "account_id" {
  description = "Expected AWS account; Terraform refuses to run against any other."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must have 12 digits."
  }
}

variable "ado_organization" {
  description = "Azure DevOps organization name, as in https://dev.azure.com/<name>."
  type        = string
  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9-]{0,49}$", var.ado_organization))
    error_message = "ado_organization is the organization name only, without the URL."
  }
}

variable "ado_organization_id" {
  description = "Azure DevOps organization GUID (the OIDC issuer is vstoken.dev.azure.com/<GUID>)."
  type        = string
  validation {
    condition     = can(regex("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$", var.ado_organization_id))
    error_message = "ado_organization_id must be a lowercase GUID."
  }
}

variable "ado_project" {
  description = "Azure DevOps project allowed to upload reports."
  type        = string
  validation {
    # * and ? are wildcards in IAM resources; / would change the prefix.
    condition     = can(regex("^[^/*?$]{1,64}$", var.ado_project))
    error_message = "ado_project cannot contain / * ? or $."
  }
}

variable "ado_service_connection" {
  description = "Name of the AWS service connection (with OIDC) that may assume the pipeline role."
  type        = string
  validation {
    condition     = can(regex("^[^/*?$]{1,100}$", var.ado_service_connection))
    error_message = "ado_service_connection cannot contain / * ? or $."
  }
}

variable "report_retention_days" {
  description = "Days a report stays in S3."
  type        = number
  default     = 90
}

variable "audit_retention_days" {
  description = "Days that S3 Object Lock protects each audit record. A change only applies to new records."
  type        = number
  default     = 365
  validation {
    condition     = var.audit_retention_days >= 1 && floor(var.audit_retention_days) == var.audit_retention_days
    error_message = "audit_retention_days must be a whole number of days, at least 1."
  }
}

variable "manage_security_hub" {
  description = "Enable Security Hub CSPM (without default standards). Set to false if the account already has it: destroy would disable it."
  type        = bool
  default     = true
}

variable "enable_inspector" {
  description = "Enable Amazon Inspector for ECR images. Billed per image."
  type        = bool
  default     = false
}

variable "alert_email" {
  description = "Who gets the alarms and the budget warnings. Empty: nobody. The address must confirm the subscription."
  type        = string
  default     = ""
  validation {
    condition     = var.alert_email == "" || can(regex("^[^@\\s]+@[^@\\s]+[.][^@\\s]+$", var.alert_email))
    error_message = "alert_email must be one email address, or empty."
  }
}

variable "notice_sender" {
  description = "Address that writes to people about their expiring exceptions, with Amazon SES. Empty: no warnings. The address must confirm it."
  type        = string
  default     = ""
  validation {
    condition     = var.notice_sender == "" || can(regex("^[^@\\s]+@[^@\\s]+[.][^@\\s]+$", var.notice_sender))
    error_message = "notice_sender must be one email address, or empty."
  }
}

variable "monthly_budget_usd" {
  description = "Warns by email when the month passes 80 % of this, or is forecast to pass it. It covers the whole account."
  type        = number
  default     = 10
  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be more than 0."
  }
}

variable "github_repositories" {
  description = "GitHub repositories (owner/name) that the pipelines of the project build, to read their approved exceptions."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for r in var.github_repositories : can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", r))])
    error_message = "Use owner/name, without wildcards."
  }
}
