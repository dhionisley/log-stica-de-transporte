'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Bus,
  ClipboardList,
  Radio,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  apiRequest,
  subscribeOperationsRealtime,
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

interface HotelSummary {
  id: string;
  commercialName: string;
}

interface WorkServiceSummary {
  id: string;
  clientCompanyId: string;
  employeeId: string;
  startsAt: string;
  status: string;
}

export default function OperationsHomePage() {
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [overview, setOverview] = useState<OperationsOverviewResponse | null>(null);
  const [fleetMap, setFleetMap] = useState<FleetMapVehicle[]>([]);
  const [hotels, setHotels] = useState<HotelSummary[]>([]);
  const [workersCount, setWorkersCount] = useState(0);
  const [services, setServices] = useState<WorkServiceSummary[]>([]);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [events, setEvents] = useState<RealtimeStreamEvent[]>([]);
  const [sseStatus, setSseStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSession(getSession());
    return subscribeSessionChanges(setSession);
  }, []);

  const loadDashboard = useCallback(async () => {
    const active = getSession();
    if (!active?.tenantId) {
      setOverview(null);
      setFleetMap([]);
      setHotels([]);
      setWorkersCount(0);
      setServices([]);
      setPendingRequestsCount(0);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [ovRes, vehRes, hRes, wRes, sRes, rRes] = await Promise.all([
        apiRequest<OperationsOverviewResponse>('/operations/overview'),
        apiRequest<FleetMapVehicle[]>('/operations/vehicles').catch(() => []),
        apiRequest<{ items?: HotelSummary[] }>('/clients').catch(() => ({ items: [] })),
        apiRequest<{ items?: unknown[]; total?: number }>('/workforce/employees').catch(() => ({
          items: [],
          total: 0,
        })),
        apiRequest<{ items?: WorkServiceSummary[] } | WorkServiceSummary[]>('/work-services').catch(
          () => [],
        ),
        apiRequest<{ items?: Array<{ status: string }> }>('/transport-requests').catch(() => ({
          items: [],
        })),
      ]);

      setOverview(ovRes);
      setFleetMap(Array.isArray(vehRes) ? vehRes : []);
      setHotels(hRes.items ?? []);
      setWorkersCount(wRes.total ?? wRes.items?.length ?? 0);
      setServices(Array.isArray(sRes) ? sRes : (sRes.items ?? []));
      setPendingRequestsCount(
        (rRes.items ?? []).filter((r) => r.status === 'DRAFT' || r.status === 'SUBMITTED').length,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar painel operacional');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [session?.tenantId, loadDashboard]);

  useEffect(() => {
    if (!session?.tenantId) {
      setSseStatus('idle');
      return;
    }

    return subscribeOperationsRealtime(
      {
        tenantId: session.tenantId,
        actorRole: session.role,
        actorSubjectId: session.actorId ?? session.email ?? 'operacao-web',
      },
      (event) => setEvents((prev) => [event, ...prev].slice(0, 20)),
      (state) => setSseStatus(state),
    );
  }, [session?.tenantId, session?.role, session?.actorId, session?.email]);

  const hotelName = (id: string) =>
    hotels.find((h) => h.id === id)?.commercialName ?? 'Hotel Parceiro';

  const kpis = [
    {
      label: 'Hotéis Atendidos',
      value: hotels.length,
      helper: 'Unidades hoteleiras ativas',
      icon: Building2,
      tone: 'text-amber-700 bg-amber-50',
      href: '/hotels',
    },
    {
      label: 'Trabalhadores na Base',
      value: workersCount,
      helper: `${services.length} serviço(s) / turno(s) programados`,
      icon: Users,
      tone: 'text-blue-700 bg-blue-50',
      href: '/workers',
    },
    {
      label: 'Vans & Rotas Ativas',
      value: overview?.activeTripsCount ?? 0,
      helper: `${pendingRequestsCount} pedido(s) de hotel aguardando`,
      icon: Bus,
      tone: 'text-emerald-700 bg-emerald-50',
      href: '/trips',
    },
    {
      label: 'Alertas & SOS',
      value: overview?.openAlertsCount ?? 0,
      helper: `${overview?.criticalAlertsCount ?? 0} emergência(s) crítica(s)`,
      icon: ShieldAlert,
      tone: 'text-red-700 bg-red-50',
      href: '/safety',
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Central Operacional • Equipes &amp; Transporte para Hotéis
          </p>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">
            Operação do Dia
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Acompanhe escalas nos hotéis, pedidos de busca/retorno, vans em deslocamento e alertas da equipe em tempo real.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/services"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 transition-colors"
          >
            <Briefcase className="h-4 w-4" />
            <span>Nova Escala em Hotel</span>
          </Link>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {!session?.tenantId && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-amber-950">
            <strong className="font-semibold">Selecione ou cadastre sua operadora para começar.</strong>{' '}
            No menu Acesso / Empresa você entra no ambiente de demonstração de hotelaria em 1 clique.
          </div>
          <Link
            href="/login"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shrink-0"
          >
            Acessar Operadora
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

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:border-amber-300 transition-colors block"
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
            </Link>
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
                <Briefcase className="h-4 w-4 text-amber-600" />
                <span>Escalas &amp; Serviços nos Hotéis ({services.length})</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Turnos agendados para a equipe nas unidades hoteleiras.
              </p>
            </div>
            <Link
              href="/services"
              className="text-xs font-semibold text-amber-700 hover:underline"
            >
              Gerenciar todas →
            </Link>
          </div>

          <div className="divide-y divide-slate-100">
            {services.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum turno agendado ainda. Clique em &ldquo;Nova Escala em Hotel&rdquo; para escalar trabalhadores.
              </div>
            ) : (
              services.slice(0, 6).map((svc) => (
                <div key={svc.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {hotelName(svc.clientCompanyId)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Início: {new Date(svc.startsAt).toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    {svc.status === 'OFFERED'
                      ? 'Aguardando Aceite'
                      : svc.status === 'ACCEPTED'
                        ? 'Confirmado'
                        : svc.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Radio className="h-4 w-4 text-emerald-600" />
              <span>Feed Ao Vivo</span>
            </h2>
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              {sseStatus === 'connected' ? 'Ao Vivo' : 'Aguardando'}
            </span>
          </div>

          {events.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Embarques, check-ins nos hotéis e alertas de rota aparecerão aqui automaticamente.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-56 overflow-y-auto text-xs">
              {events.map((evt, idx) => (
                <li key={evt.event_id ?? idx} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">{evt.type ?? 'Atualização'}</span>
                  <span className="text-slate-400 font-mono shrink-0">
                    {evt.occurred_at ? new Date(evt.occurred_at).toLocaleTimeString('pt-BR') : 'agora'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <Link
              href="/requests"
              className="flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>Pedidos de Transporte ({pendingRequestsCount})</span>
            </Link>
            <Link
              href="/workers"
              className="block w-full text-center py-2 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800"
            >
              Cadastrar Trabalhadores &amp; Hotéis
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
