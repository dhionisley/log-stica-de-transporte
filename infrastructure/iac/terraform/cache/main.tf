variable "environment" { type = string }
variable "engine_version" { type = string }
variable "transit_tls" { type = bool }
variable "subnet_group_name" { type = string }
variable "tags" { type = map(string) }

output "cache_spec" {
  value = {
    cluster_id        = "transport-${var.environment}-redis"
    engine            = "redis"
    engine_version    = var.engine_version
    transit_tls       = var.transit_tls
    at_rest_encrypted = true
    aof_enabled       = true
    maxmemory_policy  = "noeviction"
    subnet_group_name = var.subnet_group_name
    tags              = var.tags
  }
}
