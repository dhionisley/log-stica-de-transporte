variable "environment" { type = string }
variable "engine_version" { type = string }
variable "postgis_version" { type = string }
variable "multi_az" { type = bool }
variable "backup_retention_days" { type = number }
variable "subnet_group_name" { type = string }
variable "tags" { type = map(string) }

output "database_spec" {
  value = {
    cluster_identifier    = "transport-${var.environment}-postgis"
    engine                = "postgres"
    engine_version        = var.engine_version
    postgis_version       = var.postgis_version
    multi_az              = var.multi_az
    storage_encrypted     = true
    pitr_enabled          = true
    backup_retention_days = var.backup_retention_days
    app_role_policy       = "NOSUPERUSER NOBYPASSRLS (FORCE ROW LEVEL SECURITY)"
    subnet_group_name     = var.subnet_group_name
    deletion_protection   = var.environment == "production"
    tags                  = var.tags
  }
}
