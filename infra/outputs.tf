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
