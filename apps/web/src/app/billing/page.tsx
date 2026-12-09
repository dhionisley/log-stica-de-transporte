'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Receipt, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface ContractItem {
  id: string;
  contractNumber: string;
  title: string;
  status: string;
  clientCompanyId?: string;
}

export default function BillingPage() {
  const [contracts, setContracts] = useState<ContractItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadContracts = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<ContractItem[] | { items?: ContractItem[] }>('/contracts');
      setContracts(Array.isArray(data) ? data : (data.items ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar contratos comerciais');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContracts();
  }, [loadContracts]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Contratos, Precisão BigInt, NFS-e & PIX/Boleto
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Faturamento & Fiscal</h1>
          <p className="text-sm text-slate-500 mt-1">
            Contratos versionados imutáveis, pré-faturamento idempotente sem mutação operacional e emissão fiscal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadContracts()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar Contratos</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            title: 'Motor Monetário BigInt',
            desc: 'Cálculos exatos em numeric(19,4) sem erros de ponto flutuante e DSL declarativa auditável.',
          },
          {
            title: 'NFS-e com Recuperação Pós-Timeout',
            desc: 'Consulta obrigatória de status antes de qualquer retentativa evitando dupla emissão fiscal.',
          },
          {
            title: 'PIX / Boleto & Conciliação HMAC',
            desc: 'Webhooks assinados, pagamento parcial, crédito excedente e conciliação manual auditada.',
          },
        ].map((card) => (
          <div key={card.title} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <Receipt className="h-4 w-4 text-blue-600" />
              <span>{card.title}</span>
            </div>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">{card.desc}</p>
          </div>
        ))}
      </div>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <FileText className="h-4 w-4 text-indigo-600" />
            <span>Contratos Comerciais ({contracts.length})</span>
          </h2>
        </div>

        {contracts.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Nenhum contrato listado para o tenant ativo. Crie contratos e ciclos via API `/contracts` e `/billing/cycles`.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Número</th>
                <th className="px-5 py-3">Título</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contracts.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900">
                    {c.contractNumber}
                  </td>
                  <td className="px-5 py-3 text-slate-700">{c.title}</td>
                  <td className="px-5 py-3">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {c.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 font-mono text-xs text-slate-400">{c.id.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
