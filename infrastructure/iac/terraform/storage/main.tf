variable "environment" { type = string }
variable "region" { type = string }
variable "evidence_retention_days" { type = number }
variable "export_archive_retention_days" { type = number }
variable "tags" { type = map(string) }

output "storage_spec" {
  value = {
    bucket_name                   = "transport-${var.environment}-${var.region}-assets"
    block_public_access           = true
    versioning_enabled            = true
    encryption                    = "SSE-KMS"
    signed_url_mandatory          = true
    evidence_retention_days       = var.evidence_retention_days
    export_archive_retention_days = var.export_archive_retention_days
    tags                          = var.tags
  }
}
