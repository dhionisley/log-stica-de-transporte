output "topology_summary" {
  description = "Resumo declarativo da topologia provisionada por ambiente"
  value = {
    environment   = var.environment
    region        = var.region
    network       = module.network.network_spec
    database      = module.database.database_spec
    cache         = module.cache.cache_spec
    storage       = module.storage.storage_spec
    secrets       = module.secrets.secret_names
    observability = module.observability.slo_policy
  }
}
