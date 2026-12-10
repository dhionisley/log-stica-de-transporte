'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, FileText, Plus, Receipt, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface ContractItem {
  id: string;
  contractNumber: string;
  title: string;
  status: string;
  clientCompanyId?: string;
}

interface ClientOption {
  id: string;
  commercialName?: string;
  legalName?: string;
}

export default function BillingPage() {
  const [contracts, setContracts] = useState<ContractItem[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [clientCompanyId, setClientCompanyId] = useState('');
  const [title, setTitle] = useState('Contrato Transporte de Equipe — Hotelaria');
  const [unitPrice, setUnitPrice] = useState('450.00');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [contractsRes, clientsRes] = await Promise.all([
        apiRequest<ContractItem[] | { items?: ContractItem[] }>('/contracts'),
        apiRequest<{ items?: ClientOption[] }>('/clients').catch(() => ({ items: [] })),
      ]);
      setContracts(Array.isArray(contractsRes) ? contractsRes : (contractsRes.items ?? []));
      const list = clientsRes.items ?? [];
      setClients(list);
      if (!clientCompanyId && list[0]?.id) {
        setClientCompanyId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar contratos comerciais');
    } finally {
      setLoading(false);
    }
  }, [clientCompanyId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateContractWithRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientCompanyId) {
      setError('Cadastre e selecione uma empresa cliente primeiro na aba Frota & Cadastros.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const contract = await apiRequest<ContractItem>('/contracts', {
        method: 'POST',
        body: JSON.stringify({
          clientCompanyId,
          contractNumber: `CTR-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`,
          title: title.trim(),
        }),
      });
      const version = await apiRequest<{ id: string }>(`/contracts/${contract.id}/versions`, {
        method: 'POST',
        body: JSON.stringify({
          validFrom: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
          billingCycleType: 'MONTHLY',
          currencyCode: 'BRL',
          rules: [
            {
              ruleCode: 'TRIP_BASE',
              ruleType: 'PER_TRIP',
              priority: 1,
              parameters: { unitPrice: unitPrice.trim() },
            },
          ],
        }),
      });
      await apiRequest(`/contracts/${contract.id}/versions/${version.id}/activate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMessage(
        `Contrato ${contract.contractNumber} criado com versão ativa (R$ ${unitPrice}/viagem em precisão BigInt).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar contrato');
    } finally {
      setBusy(false);
    }
  };

  const handleCalculateCycle = async (contractId: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const now = new Date();
      const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const cycleRes = await apiRequest<{ cycle: { id: string } }>('/billing/cycles', {
        method: 'POST',
        body: JSON.stringify({
          contractId,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
        }),
      });
      const calc = await apiRequest<{ preInvoice?: { id: string; total: string }; itemCount?: number }>(
        `/billing/cycles/${cycleRes.cycle.id}/calculate`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setMessage(
        `Pré-fatura calculada (ciclo ${cycleRes.cycle.id.slice(0, 8)}): total BRL ${calc.preInvoice?.total ?? '0.0000'}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao calcular pré-fatura');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Contratos com Hotéis, Pré-Faturas, NFS-e &amp; PIX
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Faturamento dos Hotéis</h1>
          <p className="text-sm text-slate-500 mt-1">
            Gerencie contratos de transporte por hotel, feche ciclos mensais e calcule pré-faturas automaticamente.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleCreateContractWithRule}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="h-4 w-4 text-blue-600" />
            <span>Novo Contrato + Regra Ativa</span>
          </h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel Contratante</label>
            <select
              required
              value={clientCompanyId}
              onChange={(e) => setClientCompanyId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Selecione um cliente</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.commercialName ?? c.legalName ?? c.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Título do Contrato</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Valor por Viagem (BRL)
            </label>
            <input
              type="text"
              required
              pattern="^\d+(\.\d{1,4})?$"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Receipt className="h-4 w-4" />
            <span>{busy ? 'Processando...' : 'Criar & Ativar Contrato'}</span>
          </button>
        </form>

        <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="h-4 w-4 text-indigo-600" />
              <span>Contratos Comerciais ({contracts.length})</span>
            </h2>
          </div>

          {contracts.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Nenhum contrato cadastrado para o tenant ativo. Crie o primeiro usando o formulário ao lado.
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Número</th>
                  <th className="px-5 py-3">Título</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Faturamento</th>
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
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCalculateCycle(c.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <Calculator className="h-3.5 w-3.5" />
                        <span>Calcular Pré-Fatura</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
