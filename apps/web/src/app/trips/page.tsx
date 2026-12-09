'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle, Play, RefreshCw, Sparkles } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface TripRecord {
  id: string;
  tripCode?: string;
  code?: string;
  status: string;
  plannedDepartureAt?: string;
  driverId?: string | null;
  vehicleId?: string | null;
}

export default function TripsPage() {
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadTrips = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<TripRecord[] | { items?: TripRecord[] }>('/trips');
      setTrips(Array.isArray(data) ? data : (data.items ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar viagens');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  const runAction = async (tripId: string, action: 'optimize' | 'dispatch' | 'complete') => {
    setBusyId(tripId);
    setError(null);
    setFeedback(null);
    try {
      if (action === 'optimize') {
        const res = await apiRequest<{ feasible?: boolean; recommendations?: unknown[] }>(
          '/optimization/runs',
          { method: 'POST', body: JSON.stringify({ tripId, mode: 'BATCH' }) },
        );
        setFeedback(
          `Otimização concluída (viável: ${res.feasible ? 'sim' : 'não'}, recomendações: ${res.recommendations?.length ?? 0}).`,
        );
      } else if (action === 'dispatch') {
        await apiRequest(`/trips/${tripId}/dispatch`, { method: 'POST', body: JSON.stringify({}) });
        setFeedback(`Viagem ${tripId.slice(0, 8)} despachada com sucesso.`);
      } else {
        await apiRequest(`/trips/${tripId}/complete`, { method: 'POST', body: JSON.stringify({}) });
        setFeedback(`Viagem ${tripId.slice(0, 8)} concluída.`);
      }
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao executar ação na viagem');
    } finally {
      setBusyId(null);
    }
  };

  const filtered =
    statusFilter === 'ALL' ? trips : trips.filter((t) => t.status === statusFilter);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Planejamento, Despacho & Solver OR
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Viagens & Otimização</h1>
          <p className="text-sm text-slate-500 mt-1">
            Gerencie viagens planejadas, acione recomendações do solver de otimização e acompanhe o ciclo operacional.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTrips()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar Lista</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {feedback}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {['ALL', 'PLANNED', 'CONFIRMED', 'DISPATCHED', 'COMPLETED', 'CANCELLED'].map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              statusFilter === status
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {status === 'ALL' ? 'Todas' : status}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <CalendarDays className="h-8 w-8 mx-auto text-slate-400 mb-2" />
            <p className="text-sm font-medium text-slate-700">Nenhuma viagem encontrada neste filtro</p>
            <p className="text-xs mt-1">
              Certifique-se de que a sessão do tenant está ativa e a API está online.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Viagem</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Partida Prevista</th>
                  <th className="px-5 py-3">Alocação</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((trip) => (
                  <tr key={trip.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-900">
                      {trip.tripCode ?? trip.code ?? trip.id.slice(0, 8)}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {trip.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      {trip.plannedDepartureAt
                        ? new Date(trip.plannedDepartureAt).toLocaleString('pt-BR')
                        : '—'}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500 font-mono">
                      Mot: {trip.driverId ? trip.driverId.slice(0, 6) : '—'} | Veíc:{' '}
                      {trip.vehicleId ? trip.vehicleId.slice(0, 6) : '—'}
                    </td>
                    <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyId === trip.id}
                        onClick={() => void runAction(trip.id, 'optimize')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Otimizar</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === trip.id}
                        onClick={() => void runAction(trip.id, 'dispatch')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Despachar</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === trip.id}
                        onClick={() => void runAction(trip.id, 'complete')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold"
                      >
                        <CheckCircle className="h-3.5 w-3.5" />
                        <span>Concluir</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
