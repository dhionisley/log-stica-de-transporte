variable "environment" {
  description = "Ambiente alvo de deploy (staging ou production)"
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment deve ser staging ou production."
  }
}

variable "region" {
  description = "Região cloud primária (ex.: sa-east-1)"
  type        = string
  default     = "sa-east-1"
}

variable "vpc_cidr" {
  description = "Bloco CIDR da VPC privada"
  type        = string
  default     = "10.40.0.0/16"
}

variable "availability_zones" {
  description = "Zonas de disponibilidade para alta disponibilidade Multi-AZ"
  type        = list(string)
  default     = ["sa-east-1a", "sa-east-1b"]
}

variable "postgres_version" {
  type    = string
  default = "17"
}

variable "postgis_version" {
  type    = string
  default = "3.5"
}

variable "db_backup_retention_days" {
  type    = number
  default = 35
}

variable "redis_version" {
  type    = string
  default = "7.2"
}

variable "evidence_retention_days" {
  type    = number
  default = 1825
}

variable "export_archive_retention_days" {
  type    = number
  default = 90
}

variable "secret_rotation_days" {
  type    = number
  default = 90
}

variable "sli_p95_latency_ms" {
  type    = number
  default = 350
}

variable "sli_error_rate_max" {
  type    = number
  default = 0.01
}

variable "sos_ack_sla_seconds" {
  type    = number
  default = 30
}

variable "log_retention_days" {
  type    = number
  default = 90
}

variable "extra_tags" {
  type    = map(string)
  default = {}
}
