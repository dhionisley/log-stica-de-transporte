# Infrastructure as Code (Terraform / OpenTofu >= 1.6)

Esta pasta define a topologia declarativa da **Transport Platform SaaS** por ambiente (`staging`, `production`), separando responsabilidades em 6 módulos desacoplados:

- `network`: VPC, sub-redes públicas (ingress/ALB) e privadas (API, Workers, PostGIS, Redis), sem exposição pública do banco ou cache.
- `database`: PostgreSQL 17 + PostGIS 3.5 gerenciado, Multi-AZ, criptografia em repouso, backup automático + PITR (retenção configurável) e parâmetros de `shared_memory` / conexões.
- `cache`: Redis 7 em rede privada com TLS em trânsito, AOF e política `noeviction` para filas BullMQ/Outbox.
- `storage`: Bucket S3-compatible privado (`block_public_access = true`), versionamento, criptografia SSE-KMS e lifecycle para evidências/documentos/exportações LGPD.
- `secrets`: Catálogo declarativo de chaves/segredos gerenciados fora do repositório (Secret Manager / Vault) com janela de rotação.
- `observability`: Especificação de alertas SLI/SLO (erro 5xx, latência p95, tempo de reconhecimento de SOS crítico, lag de outbox e expiração documental).

## Uso

```sh
cd infrastructure/iac/terraform
terraform init
terraform plan -var="environment=staging" -var="region=sa-east-1"
```

> Nunca versione arquivos `.tfvars` com segredos reais; injete credenciais via backend remoto criptografado ou OIDC do pipeline.
