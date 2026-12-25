output "pipeline_role_arn" {
  description = "\"Role to assume\" of the AWS service connection in Azure DevOps."
  value       = module.pipeline_identity.role_arn
}

output "reports_bucket" {
  description = "Bucket for the S3Upload step."
  value       = module.storage.reports_bucket_name
}

output "report_prefix" {
  description = "Only prefix the pipeline may write to."
  value       = module.pipeline_identity.report_prefix
}

output "failure_queue_url" {
  description = "SQS queue with the events that could not be ingested."
  value       = module.ingest.failure_queue_url
}

output "audit_bucket" {
  description = "Bucket with the protected copy of the audit trail."
  value       = module.audit.bucket_name
}

output "audit_failure_queue_url" {
  description = "SQS queue with the audit records that could not be copied to the bucket."
  value       = module.audit.failure_queue_url
}

output "registry_prefix" {
  description = "Where the pipelines read their approved exceptions: one folder per repository."
  value       = module.pipeline_identity.registry_prefix
}

output "registry_failure_queue_url" {
  description = "SQS queue with the decisions that did not reach the pipelines."
  value       = module.registry.failure_queue_url
}

output "portal_url" {
  description = "Address of the web portal."
  value       = module.portal.origin
}

output "portal_bucket" {
  description = "Bucket with the portal's static files."
  value       = module.portal.bucket
}

output "portal_distribution_id" {
  description = "CloudFront distribution of the portal, to invalidate its cache."
  value       = module.portal.distribution_id
}

output "user_pool_id" {
  description = "Cognito user pool where portal users are created."
  value       = module.identity.user_pool_id
}
