'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Bus,
  MapPin,
  Radio,
  RefreshCw,
  ShieldAlert,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  subscribeOperationsRealtime,
  type PilotSliSnapshot,
  type RealtimeStreamEvent,
} from '../lib/api-client';
import { getSession, subscribeSessionChanges, type OperatorSession } from '../lib/session';
import { LiveOperationsMap, type FleetMapVehicle } from '../components/cco/live-operations-map';

interface OperationsOverviewResponse {
  activeTripsCount: number;
  trackedVehiclesCount: number;
  openAlertsCount: number;
  criticalAlertsCount: number;
  activeSessionsCount: number;
}

interface OperationalAlertItem {
  id: string;
  alertType: string;
  severity: string;
  status: string;
  detectedAt: string;
}

export default function OperationsCenterPage() {
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [overview, setOverview] = useState<OperationsOverviewResponse | null>(null);
  const [fleetMap, setFleetMap] = useState<FleetMapVehicle[]>([]);
  const [alerts, setAlerts] = useState<OperationalAlertItem[]>([]);
  const [sli, setSli] = useState<PilotSliSnapshot | null>(null);
  const [events, setEvents] = useState<RealtimeStreamEvent[]>([]);
  const [sseStatus, setSseStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [loading, setLoading] = useState(false);
  const [draining, setDraining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setSession(getSession());
    return subscribeSessionChanges(setSession);
  }, []);

  const loadOverview = useCallback(async () => {
    const active = getSession();
    setLoading(true);
    setError(null);
    try {
      const sliData = await apiRequest<PilotSliSnapshot>('/health/sli', {
        skipTenantHeader: true,
      }).catch(() => null);
      setSli(sliData);

      if (!active?.tenantId) {
        setOverview(null);
        setFleetMap([]);
        setAlerts([]);
        return;
      }

      const [overviewRes, vehiclesRes, alertsRes] = await Promise.all([
        apiRequest<OperationsOverviewResponse>('/operations/overview'),
        apiRequest<FleetMapVehicle[]>('/operations/vehicles').catch(() => []),
        apiRequest<OperationalAlertItem[]>('/operations/alerts?status=OPEN').catch(() => []),
      ]);
      setOverview(overviewRes);
      setFleetMap(Array.isArray(vehiclesRes) ? vehiclesRes : []);
      setAlerts(Array.isArray(alertsRes) ? alertsRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao consultar a Central de Operações');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [session?.tenantId, loadOverview]);

  useEffect(() => {
    if (!session?.tenantId) {
      setSseStatus('idle');
      return;
    }

    const unsubscribe = subscribeOperationsRealtime(
      {
        tenantId: session.tenantId,
        actorRole: session.role,
        actorSubjectId: session.actorId ?? session.email ?? 'web-cco',
      },
      (event) => {
        setEvents((prev) => [event, ...prev].slice(0, 25));
      },
      (state) => setSseStatus(state),
    );

    return unsubscribe;
  }, [session?.tenantId, session?.role, session?.actorId, session?.email]);

  const handleDrainOutbox = async () => {
    if (!session?.tenantId) return;
    setDraining(true);
    setStatusMessage(null);
    setError(null);
    try {
      const res = await apiRequest<{
        results: Array<{ details: Record<string, unknown> }>;
      }>('/runtime/workers/outbox-drain', {
        method: 'POST',
        body: JSON.stringify({ limit: 50 }),
      });
      const details = res.results?.[0]?.details;
      setStatusMessage(
        `Outbox drenado: ${String(details?.publishedCount ?? 0)} eventos publicados, ${String(details?.realtimeBroadcastCount ?? 0)} broadcasts SSE e ${String(details?.notificationsDispatched ?? 0)} notificações.`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao drenar outbox');
    } finally {
      setDraining(false);
    }
  };

  const kpis = [
    {
      label: 'Viagens em Operação',
      value: overview?.activeTripsCount ?? '—',
      helper: 'Planejadas, confirmadas e em rota',
      icon: Bus,
      tone: 'text-blue-600 bg-blue-50',
    },
    {
      label: 'Veículos Rastreados',
      value: overview?.trackedVehiclesCount ?? '—',
      helper: 'Com telemetria ativa na frota',
      icon: MapPin,
      tone: 'text-indigo-600 bg-indigo-50',
    },
    {
      label: 'Alertas Abertos',
      value: overview?.openAlertsCount ?? '—',
      helper: `${overview?.criticalAlertsCount ?? 0} em prioridade crítica`,
      icon: ShieldAlert,
      tone: 'text-red-600 bg-red-50',
    },
    {
      label: 'Sessões GPS Ativas',
      value: overview?.activeSessionsCount ?? '—',
      helper: 'Motoristas transmitindo posição',
      icon: Wifi,
      tone: 'text-emerald-600 bg-emerald-50',
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            CCO • Operação Multitenant em Tempo Real
          </p>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">
            Central de Operações
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Mapa tático de frota, stream SSE autorizado, alertas operacionais e indicadores SLI ao vivo.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDrainOutbox()}
            disabled={!session?.tenantId || draining}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <Zap className="h-4 w-4" />
            <span>{draining ? 'Drenando...' : 'Drenar Outbox'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {!session?.tenantId && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-blue-900">
            <strong className="font-semibold">Comece criando ou selecionando um tenant.</strong>{' '}
            Em Sessão &amp; Tenant você pode provisionar sua transportadora em 1 clique ou ativar o tenant piloto.
          </div>
          <Link
            href="/login"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shrink-0"
          >
            Abrir Sessão / Criar Tenant
          </Link>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800">
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                  {item.label}
                </span>
                <span className={`p-2 rounded-lg ${item.tone}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-4 text-3xl font-bold text-slate-900">{item.value}</p>
              <p className="mt-1 text-xs text-slate-400">{item.helper}</p>
            </div>
          );
        })}
      </div>

      <LiveOperationsMap
        vehicles={fleetMap}
        criticalAlertsCount={overview?.criticalAlertsCount ?? 0}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Radio className="h-4 w-4 text-emerald-600" />
                <span>Stream em Tempo Real (SSE Autorizado)</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Tópico:{' '}
                <span className="font-mono">
                  {session?.tenantId
                    ? `tenant:${session.tenantId.slice(0, 8)}…:operations.overview`
                    : 'aguardando sessão'}
                </span>
              </p>
            </div>
            <span
              className={`text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full border ${
                sseStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : sseStatus === 'connecting'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : sseStatus === 'error'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              {sseStatus === 'connected'
                ? 'Conectado'
                : sseStatus === 'connecting'
                  ? 'Conectando'
                  : sseStatus === 'error'
                    ? 'Reconectando'
                    : 'Desconectado'}
            </span>
          </div>

          <div className="p-6">
            {events.length === 0 ? (
              <div className="border-2 border-dashed border-slate-200 rounded-xl p-8 text-center bg-slate-50/50">
                <Activity className="h-7 w-7 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-700">
                  Aguardando eventos do Transactional Outbox
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Despachos de viagem, embarques, alertas e SOS aparecem aqui instantaneamente. Clique em &ldquo;Drenar Outbox&rdquo; para forçar entrega imediata.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {events.map((evt, idx) => (
                  <li key={evt.event_id ?? idx} className="py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 font-mono">
                        {evt.type ?? 'domain.event'}
                      </span>
                      <p className="text-xs text-slate-600 mt-1 font-mono truncate">
                        {evt.resource_type ?? 'Resource'} • {evt.resource_id ?? '—'}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                      {evt.occurred_at ? new Date(evt.occurred_at).toLocaleTimeString('pt-BR') : 'agora'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Alertas Operacionais ({alerts.length}) &amp; SLI
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Indicadores coletados em tempo real pela API.
            </p>
          </div>

          {alerts.length > 0 && (
            <ul className="space-y-2 max-h-40 overflow-y-auto">
              {alerts.slice(0, 5).map((alert) => (
                <li
                  key={alert.id}
                  className="p-2.5 rounded-xl bg-red-50/70 border border-red-100 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-semibold text-red-900 truncate">{alert.alertType}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-600 text-white">
                    {alert.severity}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Latência p95</dt>
              <dd className="text-lg font-bold text-slate-900 mt-1 font-mono">
                {typeof sli?.p95LatencyMs === 'number' ? `${Math.round(sli.p95LatencyMs)}ms` : '—'}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Requisições</dt>
              <dd className="text-lg font-bold text-slate-900 mt-1 font-mono">
                {sli?.totalRequests ?? '—'}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Taxa de Erro</dt>
              <dd className="text-lg font-bold text-slate-900 mt-1 font-mono">
                {typeof sli?.errorRate === 'number' ? `${(sli.errorRate * 100).toFixed(2)}%` : '—'}
              </dd>
            </div>
            <div className="p-3 rounded-xl bg-red-50/70 border border-red-100">
              <dt className="text-red-700">SOS Processados</dt>
              <dd className="text-lg font-bold text-red-700 mt-1 font-mono">
                {sli?.sosCount ?? 0}
              </dd>
            </div>
          </dl>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <Link
              href="/fleet"
              className="block w-full text-center py-2 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 transition-colors"
            >
              Cadastrar Clientes, Frota &amp; Motoristas
            </Link>
            <Link
              href="/trips"
              className="block w-full text-center py-2 px-3 rounded-lg bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-700 border border-blue-200 transition-colors"
            >
              Planejar &amp; Despachar Viagens
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
