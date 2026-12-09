variable "environment" { type = string }
variable "region" { type = string }
variable "vpc_cidr" { type = string }
variable "availability_zones" { type = list(string) }
variable "tags" { type = map(string) }

locals {
  name_prefix = "transport-${var.environment}"
}

output "private_app_subnet_group_name" {
  value = "${local.name_prefix}-app-private-subnets"
}

output "private_db_subnet_group_name" {
  value = "${local.name_prefix}-db-private-subnets"
}

output "network_spec" {
  value = {
    vpc_name           = "${local.name_prefix}-vpc"
    region             = var.region
    vpc_cidr           = var.vpc_cidr
    availability_zones = var.availability_zones
    public_subnets     = [for idx, az in var.availability_zones : cidrsubnet(var.vpc_cidr, 8, idx + 1)]
    private_app_subnets = [for idx, az in var.availability_zones : cidrsubnet(var.vpc_cidr, 8, idx + 11)]
    private_db_subnets  = [for idx, az in var.availability_zones : cidrsubnet(var.vpc_cidr, 8, idx + 21)]
    database_public_access = false
    tags               = var.tags
  }
}
