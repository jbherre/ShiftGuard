# Portal users: Cognito user pool without sign-up, MFA for everyone and one group per role.
variable "account_id" { type = string }
variable "region" { type = string }
variable "portal_origin" { type = string }
variable "config_parameter" { type = string }

locals {
  # Login domains are global and public: a hash keeps them unique without showing the account id.
  login_prefix = "sg-portal-${substr(sha256("shiftguard/${var.account_id}/${var.region}"), 0, 12)}"
  # Same names as packages/core/src/access/roles.ts.
  roles = {
    Viewer           = "Reads the posture and the findings"
    Developer        = "Requests exceptions"
    SecurityApprover = "First approval of exceptions"
    RiskOwner        = "Accepts high and critical risk"
    Admin            = "Runs the platform; cannot accept risk"
  }
}

resource "aws_cognito_user_pool" "portal" {
  name                     = "shiftguard-portal"
  user_pool_tier           = "ESSENTIALS"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "ON"
  deletion_protection      = "INACTIVE" # terraform destroy must leave nothing behind

  software_token_mfa_configuration {
    enabled = true
  }
  admin_create_user_config {
    allow_admin_create_user_only = true
  }
  password_policy {
    minimum_length                   = 14
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 3
  }
  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

resource "aws_cognito_user_group" "role" {
  for_each     = local.roles
  name         = each.key
  description  = each.value
  user_pool_id = aws_cognito_user_pool.portal.id
}

resource "aws_cognito_user_pool_client" "portal" {
  name         = "shiftguard-portal"
  user_pool_id = aws_cognito_user_pool.portal.id

  # Public client with PKCE: there is no client secret to store or rotate.
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = ["${var.portal_origin}/api/auth/callback"]
  logout_urls                          = ["${var.portal_origin}/"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  # No direct password API: users only sign in through the managed login pages.
  explicit_auth_flows = ["ALLOW_REFRESH_TOKEN_AUTH"]

  # The portal keeps no token; these are the shortest useful values.
  id_token_validity      = 5
  access_token_validity  = 5
  refresh_token_validity = 60
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "minutes"
  }
  # Users cannot edit them: that needs the aws.cognito.signin.user.admin scope, not allowed above.
  read_attributes  = ["email", "email_verified"]
  write_attributes = ["email"]
}

resource "aws_cognito_user_pool_domain" "portal" {
  domain                = local.login_prefix
  user_pool_id          = aws_cognito_user_pool.portal.id
  managed_login_version = 2
}

resource "aws_cognito_managed_login_branding" "portal" {
  user_pool_id                = aws_cognito_user_pool.portal.id
  client_id                   = aws_cognito_user_pool_client.portal.id
  use_cognito_provided_values = true
}

resource "aws_ssm_parameter" "config" {
  #checkov:skip=CKV2_AWS_34:Public values (they are in the login URL); there is no secret here
  name        = var.config_parameter
  description = "Public address and login settings read by the portal API"
  type        = "String"
  value = jsonencode({
    origin   = var.portal_origin
    issuer   = "https://${aws_cognito_user_pool.portal.endpoint}"
    loginUrl = "https://${aws_cognito_user_pool_domain.portal.domain}.auth.${var.region}.amazoncognito.com"
    clientId = aws_cognito_user_pool_client.portal.id
  })
}

output "user_pool_id" { value = aws_cognito_user_pool.portal.id }
output "user_pool_arn" { value = aws_cognito_user_pool.portal.arn }
