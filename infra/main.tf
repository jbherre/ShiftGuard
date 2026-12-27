module "storage" {
  source                = "./modules/storage"
  account_id            = var.account_id
  region                = var.region
  report_retention_days = var.report_retention_days
}

module "pipeline_identity" {
  source              = "./modules/pipeline-identity"
  organization        = var.ado_organization
  organization_id     = var.ado_organization_id
  project             = var.ado_project
  service_connection  = var.ado_service_connection
  github_repositories = var.github_repositories
  reports_bucket_arn  = module.storage.reports_bucket_arn
  kms_key_arn         = module.storage.kms_key_arn
  region              = var.region
}

module "security_services" {
  source              = "./modules/security-services"
  account_id          = var.account_id
  manage_security_hub = var.manage_security_hub
  enable_inspector    = var.enable_inspector
}

module "alerts" {
  source             = "./modules/alerts"
  account_id         = var.account_id
  email              = var.alert_email
  monthly_budget_usd = var.monthly_budget_usd
}

module "ingest" {
  source               = "./modules/ingest"
  account_id           = var.account_id
  region               = var.region
  bundle_dir           = "${path.root}/../services/ingest/dist"
  reports_bucket_name  = module.storage.reports_bucket_name
  reports_bucket_arn   = module.storage.reports_bucket_arn
  scans_table_name     = module.storage.scans_table_name
  scans_table_arn      = module.storage.scans_table_arn
  findings_table_name  = module.storage.findings_table_name
  findings_table_arn   = module.storage.findings_table_arn
  pipelines_table_name = module.storage.pipelines_table_name
  pipelines_table_arn  = module.storage.pipelines_table_arn
  kms_key_arn          = module.storage.kms_key_arn
  alerts_topic_arn     = module.alerts.topic_arn

  # Imports fail until Security Hub is on.
  depends_on = [module.security_services]
}

# Portal. The API does not know the distribution (it would be a cycle): it reads its public
# address and the login settings from an SSM parameter written by module.identity.
module "api" {
  source           = "./modules/api"
  account_id       = var.account_id
  region           = var.region
  bundle_dir       = "${path.root}/../services/api/dist"
  config_parameter = "/shiftguard/portal"
  kms_key_arn      = module.storage.kms_key_arn
  tables = {
    sessions  = { name = module.storage.sessions_table_name, arn = module.storage.sessions_table_arn }
    pipelines = { name = module.storage.pipelines_table_name, arn = module.storage.pipelines_table_arn }
    scans     = { name = module.storage.scans_table_name, arn = module.storage.scans_table_arn }
    findings  = { name = module.storage.findings_table_name, arn = module.storage.findings_table_arn }
    requests  = { name = module.storage.requests_table_name, arn = module.storage.requests_table_arn }
    audit     = { name = module.storage.audit_table_name, arn = module.storage.audit_table_arn }
  }
}

module "audit" {
  source                 = "./modules/audit"
  account_id             = var.account_id
  region                 = var.region
  bundle_dir             = "${path.root}/../services/audit/dist"
  audit_table_stream_arn = module.storage.audit_table_stream_arn
  audit_retention_days   = var.audit_retention_days
  kms_key_arn            = module.storage.kms_key_arn
  alerts_topic_arn       = module.alerts.topic_arn
}

module "registry" {
  source                 = "./modules/registry"
  bundle_dir             = "${path.root}/../services/registry/dist"
  audit_table_stream_arn = module.storage.audit_table_stream_arn
  reports_bucket_name    = module.storage.reports_bucket_name
  reports_bucket_arn     = module.storage.reports_bucket_arn
  kms_key_arn            = module.storage.kms_key_arn
  alerts_topic_arn       = module.alerts.topic_arn
}

module "portal" {
  source            = "./modules/portal"
  account_id        = var.account_id
  region            = var.region
  api_function_name = module.api.function_name
  api_function_url  = module.api.function_url
}

module "identity" {
  source           = "./modules/identity"
  account_id       = var.account_id
  region           = var.region
  portal_origin    = module.portal.origin
  config_parameter = "/shiftguard/portal"
}

# Without a sender there is nobody to write as, so nothing is created.
module "scheduler" {
  count               = var.notice_sender == "" ? 0 : 1
  source              = "./modules/scheduler"
  account_id          = var.account_id
  region              = var.region
  bundle_dir          = "${path.root}/../services/scheduler/dist"
  sender              = var.notice_sender
  portal_origin       = module.portal.origin
  requests_table_name = module.storage.requests_table_name
  requests_table_arn  = module.storage.requests_table_arn
  kms_key_arn         = module.storage.kms_key_arn
  user_pool_id        = module.identity.user_pool_id
  user_pool_arn       = module.identity.user_pool_arn
  alerts_topic_arn    = module.alerts.topic_arn
}
