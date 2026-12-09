terraform {
  required_version = ">= 1.6.0"
}

locals {
  common_tags = merge(
    {
      platform    = "transport-platform"
      environment = var.environment
      managed_by  = "terraform"
      compliance  = "lgpd-rls-multitenant"
    },
    var.extra_tags,
  )
}

module "network" {
  source             = "./network"
  environment        = var.environment
  region             = var.region
  vpc_cidr           = var.vpc_cidr
  availability_zones = var.availability_zones
  tags               = local.common_tags
}

module "database" {
  source                = "./database"
  environment           = var.environment
  engine_version        = var.postgres_version
  postgis_version       = var.postgis_version
  multi_az              = var.environment == "production"
  backup_retention_days = var.db_backup_retention_days
  subnet_group_name     = module.network.private_db_subnet_group_name
  tags                  = local.common_tags
}

module "cache" {
  source            = "./cache"
  environment       = var.environment
  engine_version    = var.redis_version
  transit_tls       = true
  subnet_group_name = module.network.private_app_subnet_group_name
  tags              = local.common_tags
}

module "storage" {
  source                       = "./storage"
  environment                  = var.environment
  region                       = var.region
  evidence_retention_days      = var.evidence_retention_days
  export_archive_retention_days = var.export_archive_retention_days
  tags                         = local.common_tags
}

module "secrets" {
  source               = "./secrets"
  environment          = var.environment
  rotation_window_days = var.secret_rotation_days
  tags                 = local.common_tags
}

module "observability" {
  source                  = "./observability"
  environment             = var.environment
  sli_p95_latency_ms      = var.sli_p95_latency_ms
  sli_error_rate_max      = var.sli_error_rate_max
  sos_ack_sla_seconds     = var.sos_ack_sla_seconds
  log_retention_days      = var.log_retention_days
  tags                    = local.common_tags
}
