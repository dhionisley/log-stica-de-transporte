'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Download, ExternalLink, RefreshCw } from 'lucide-react';
import { API_BASE_URL, apiRequest, type PilotSliSnapshot } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface KpiResponse {
  operational?: {
    kpiDate?: string;
    tripsPlanned?: number;
    tripsCompleted?: number;
    passengersExpected?: number;
    emergenciesTriggered?: number;
  };
  financial?: {
    billedAmount?: string;
    receivedAmount?: string;
    pendingAmount?: string;
    invoiceCount?: number;
  };
}

interface NotificationIntent {
  id: string;
  eventType: string;
  priority: string;
  templateKey: string;
  createdAt: string;
}

export default function ReportsPage() {
  const [kpis, setKpis] = useState<KpiResponse | null>(null);
  const [sli, setSli] = useState<PilotSliSnapshot | null>(null);
  const [notifications, setNotifications] = useState<NotificationIntent[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sliData = await apiRequest<PilotSliSnapshot>('/health/sli', {
        skipTenantHeader: true,
      }).catch(() => null);
      setSli(sliData);

      if (!getSession()?.tenantId) return;

      const [kpiRes, notifRes] = await Promise.all([
        apiRequest<KpiResponse>('/reporting/kpis').catch(() => null),
        apiRequest<NotificationIntent[]>('/notifications/intents?limit=15').catch(() => []),
      ]);
      setKpis(kpiRes);
      setNotifications(Array.isArray(notifRes) ? notifRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar relatórios');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRefreshProjections = async () => {
    if (!getSession()?.tenantId) return;
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/reporting/projections/refresh', { method: 'POST', body: JSON.stringify({}) });
      setMessage('Projeções materializadas operacionais e financeiras atualizadas.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar projeções');
    }
  };

  const handleExportCsv = async () => {
    if (!getSession()?.tenantId) return;
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ id?: string; rowCount?: number; contentSha256?: string }>(
        '/reporting/exports',
        {
          method: 'POST',
          body: JSON.stringify({ exportType: 'OPERATIONAL_TRIPS', format: 'CSV' }),
        },
      );
      setMessage(
        `Exportação CSV gerada (linhas: ${res.rowCount ?? 0}, SHA-256: ${res.contentSha256?.slice(0, 12) ?? '—'}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar exportação CSV');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Analytics, Exportações LGPD, Notificações & SLI
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Relatórios & Observabilidade</h1>
          <p className="text-sm text-slate-500 mt-1">
            Projeções materializadas, CSV anti-formula-injection, notificações multicanal e especificação OpenAPI 3.1.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefreshProjections()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar Projeções</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            <Download className="h-4 w-4" />
            <span>Exportar Viagens CSV</span>
          </button>
          <a
            href={`${API_BASE_URL}/health/openapi.json`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold"
          >
            <span>OpenAPI 3.1</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Operacional (Hoje)</p>
          <p className="text-2xl font-bold text-slate-900 mt-3">
            {kpis?.operational?.tripsCompleted ?? 0} / {kpis?.operational?.tripsPlanned ?? 0} viagens
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Emergências: {kpis?.operational?.emergenciesTriggered ?? 0}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">Financeiro (BRL)</p>
          <p className="text-2xl font-bold text-slate-900 mt-3 font-mono">
            R$ {kpis?.financial?.billedAmount ?? '0.0000'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Recebido: R$ {kpis?.financial?.receivedAmount ?? '0.0000'} ({kpis?.financial?.invoiceCount ?? 0} faturas)
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase text-slate-500">SLI Runtime API</p>
          <p className="text-2xl font-bold text-slate-900 mt-3 font-mono">
            p95 {typeof sli?.p95LatencyMs === 'number' ? `${Math.round(sli.p95LatencyMs)}ms` : '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Total req: {sli?.totalRequests ?? 0} • SOS: {sli?.sosCount ?? 0}
          </p>
        </div>
      </div>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2">
          <Bell className="h-4 w-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Intenções de Notificação Multicanal ({notifications.length})
          </h2>
        </div>

        {notifications.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">
            Nenhuma intenção de notificação registrada recentemente para este tenant.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {notifications.map((n) => (
              <li key={n.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold text-slate-900 font-mono">
                    {n.templateKey}
                  </span>
                  <span className="ml-2 text-xs text-slate-500">({n.eventType})</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                    {n.priority}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {new Date(n.createdAt).toLocaleString('pt-BR')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
