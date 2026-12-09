variable "environment" { type = string }
variable "rotation_window_days" { type = number }
variable "tags" { type = map(string) }

locals {
  prefix = "/transport/${var.environment}"
}

output "secret_names" {
  value = {
    database_app_url           = "${local.prefix}/database/app_url"
    database_migration_url     = "${local.prefix}/database/migration_url"
    redis_url                  = "${local.prefix}/cache/redis_url"
    jwt_signing_key            = "${local.prefix}/iam/jwt_signing_key"
    asset_presign_hmac_key     = "${local.prefix}/storage/asset_presign_hmac_key"
    webhook_signing_master_key = "${local.prefix}/integrations/webhook_signing_key"
    notification_gateway_key   = "${local.prefix}/integrations/notification_gateway_key"
    rotation_window_days       = var.rotation_window_days
    tags                       = var.tags
  }
}
