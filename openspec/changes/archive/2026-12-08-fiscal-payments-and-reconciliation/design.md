# Design: Fiscal Provider Port, Payments (PIX/Boleto), Signed Webhooks & Reconciliation (M12)

## Idempotência Fiscal após Timeout (Seção 23 de `billing.md`)
- Cada emissão fiscal de uma `Invoice` usa chave de negócio determinística `nfse:<tenantId>:<invoiceId>`.
- Se o `IFiscalProviderPort.issue(...)` lançar timeout/erro transitório, o documento é persistido como `TIMEOUT_UNKNOWN` com `external_reference` preservado.
- Em uma nova tentativa de `issueFiscalDocument`, o serviço **sempre consulta `fiscalProvider.getStatus(externalReference)` antes de tentar emitir novamente**:
  - Se o provedor já autorizou a nota, o documento local é reconciliado para `AUTHORIZED` e vinculado à `Invoice` sem chamar `issue()` uma segunda vez.
  - Apenas se o provedor confirmar `NOT_FOUND` o serviço executa novo `issue()` com a mesma `idempotencyKey`.

## Webhooks Assinados, Pagamento Parcial, Overpayment e Conciliação Manual
- Assinatura HMAC-SHA256 verificada com `crypto.timingSafeEqual` antes de qualquer mutação de estado; callbacks sem assinatura válida são rejeitados (`INVALID_WEBHOOK_SIGNATURE`).
- Deduplicação atômica por `(tenant_id, provider, provider_event_id)` em `billing.provider_webhook_receipts` (`ON CONFLICT DO NOTHING`): callbacks repetidos retornam `duplicate: true` sem alterar saldos.
- Aritmética 100% em `MoneyDecimal` (`BigInt` escala `10^4`):
  - `allocated = min(paymentAmount, remainingInvoiceBalance)`.
  - Se `newPaidTotal < invoice.total` → `Invoice.status = 'PARTIALLY_PAID'`.
  - Se `newPaidTotal == invoice.total` → `Invoice.status = 'PAID'`.
  - Se `paymentAmount > remainingInvoiceBalance` → aloca `remainingInvoiceBalance` para fechar a fatura, preserva o saldo não alocado (`overpaymentAmount`) e registra `Payment.status = 'OVERPAID'` + `Reconciliation.status = 'OVERPAYMENT_REVIEW'`.
- Conciliação manual exige `reason` não vazio, valida `alreadyAllocated + requestedAmount <= payment.amount` e grava `audit.audit_records` + Outbox na mesma transação tenant-scoped.
