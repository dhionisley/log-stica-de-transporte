variable "environment" { type = string }
variable "sli_p95_latency_ms" { type = number }
variable "sli_error_rate_max" { type = number }
variable "sos_ack_sla_seconds" { type = number }
variable "log_retention_days" { type = number }
variable "tags" { type = map(string) }

output "slo_policy" {
  value = {
    namespace             = "transport-${var.environment}-telemetry"
    otel_collector_target = "otel-collector.internal:4317"
    health_endpoints = [
      "/internal/api/v1/health/live",
      "/internal/api/v1/health/ready",
      "/internal/api/v1/health/sli",
    ]
    alerts = {
      http_p95_latency_ms  = var.sli_p95_latency_ms
      http_5xx_error_rate  = var.sli_error_rate_max
      sos_unacked_seconds  = var.sos_ack_sla_seconds
      outbox_lag_threshold = 200
    }
    log_retention_days = var.log_retention_days
    tags               = var.tags
  }
}
