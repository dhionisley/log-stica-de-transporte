'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle, CheckSquare, Play, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface TripRecord {
  id: string;
  status: string;
  plannedStartAt?: string;
  plannedEndAt?: string;
  driverId?: string | null;
  vehicleId?: string | null;
}

interface SelectOption {
  id: string;
  label: string;
}

export default function TripsPage() {
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [clients, setClients] = useState<SelectOption[]>([]);
  const [drivers, setDrivers] = useState<SelectOption[]>([]);
  const [vehicles, setVehicles] = useState<SelectOption[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Form nova viagem
  const [clientCompanyId, setClientCompanyId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [originLabel, setOriginLabel] = useState('Ponto de Encontro — Centro');
  const [destLabel, setDestLabel] = useState('Grand Hotel Atlântico (Portaria Serviço)');

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [tripsRes, clientsRes, driversRes, vehiclesRes] = await Promise.all([
        apiRequest<TripRecord[] | { items?: TripRecord[] }>('/trips'),
        apiRequest<{ items?: Array<{ id: string; commercialName?: string; legalName?: string }> }>('/clients').catch(() => ({ items: [] })),
        apiRequest<{ items?: Array<{ id: string; licenseNumber?: string }> }>('/workforce/drivers').catch(() => ({ items: [] })),
        apiRequest<{ items?: Array<{ id: string; plate: string; fleetCode?: string }> }>('/fleet/vehicles').catch(() => ({ items: [] })),
      ]);

      setTrips(Array.isArray(tripsRes) ? tripsRes : (tripsRes.items ?? []));
      setClients(
        (clientsRes.items ?? []).map((c) => ({
          id: c.id,
          label: c.commercialName ?? c.legalName ?? c.id.slice(0, 8),
        })),
      );
      setDrivers(
        (driversRes.items ?? []).map((d) => ({
          id: d.id,
          label: `CNH ${d.licenseNumber ?? d.id.slice(0, 8)}`,
        })),
      );
      setVehicles(
        (vehiclesRes.items ?? []).map((v) => ({
          id: v.id,
          label: `${v.plate} (${v.fleetCode ?? 'VEIC'})`,
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar viagens');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handlePlanTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const start = new Date(Date.now() + 30 * 60_000);
      const end = new Date(start.getTime() + 60 * 60_000);
      const created = await apiRequest<TripRecord>('/trips/plan', {
        method: 'POST',
        body: JSON.stringify({
          ...(clientCompanyId ? { clientCompanyId } : {}),
          ...(driverId ? { driverId } : {}),
          ...(vehicleId ? { vehicleId } : {}),
          plannedStartAt: start.toISOString(),
          plannedEndAt: end.toISOString(),
          stops: [
            {
              sequenceNo: 1,
              stopType: 'PICKUP',
              locationSnapshot: { label: originLabel.trim() },
              point: { latitude: -23.55052, longitude: -46.633308 },
              plannedArrivalAt: start.toISOString(),
            },
            {
              sequenceNo: 2,
              stopType: 'DROPOFF',
              locationSnapshot: { label: destLabel.trim() },
              point: { latitude: -23.6639, longitude: -46.5383 },
              plannedArrivalAt: end.toISOString(),
            },
          ],
          passengers: [],
        }),
      });
      setFeedback(`Viagem ${created.id.slice(0, 8)} planejada com sucesso!`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao planejar nova viagem');
    } finally {
      setCreating(false);
    }
  };

  const runAction = async (
    tripId: string,
    action: 'optimize' | 'confirm' | 'dispatch' | 'complete',
  ) => {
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
      } else if (action === 'confirm') {
        await apiRequest(`/trips/${tripId}/confirm`, { method: 'POST', body: JSON.stringify({}) });
        setFeedback(`Viagem ${tripId.slice(0, 8)} confirmada.`);
      } else if (action === 'dispatch') {
        await apiRequest(`/trips/${tripId}/dispatch`, { method: 'POST', body: JSON.stringify({}) });
        setFeedback(`Viagem ${tripId.slice(0, 8)} despachada para operação.`);
      } else {
        await apiRequest(`/trips/${tripId}/complete`, { method: 'POST', body: JSON.stringify({}) });
        setFeedback(`Viagem ${tripId.slice(0, 8)} concluída.`);
      }
      await loadData();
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
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Transporte de Equipes para os Hotéis
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Rotas &amp; Embarques</h1>
          <p className="text-sm text-slate-500 mt-1">
            Monte as rotas de busca e retorno dos trabalhadores para os hotéis, aloque van e motorista e acompanhe o despacho.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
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
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {feedback}
        </div>
      )}

      <form
        onSubmit={handlePlanTrip}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Origem</label>
          <input
            type="text"
            required
            value={originLabel}
            onChange={(e) => setOriginLabel(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Destino</label>
          <input
            type="text"
            required
            value={destLabel}
            onChange={(e) => setDestLabel(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel (opcional)</label>
          <select
            value={clientCompanyId}
            onChange={(e) => setClientCompanyId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
          >
            <option value="">Sem vínculo</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Motorista (opcional)</label>
          <select
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
          >
            <option value="">A definir / Solver</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Veículo (opcional)</label>
          <select
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
          >
            <option value="">A definir / Solver</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          <span>{creating ? 'Criando...' : 'Planejar Viagem'}</span>
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {['ALL', 'PLANNED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((status) => (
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
            <p className="text-sm font-medium text-slate-700">Nenhuma viagem encontrada</p>
            <p className="text-xs mt-1">
              Use o formulário acima para planejar sua primeira viagem no tenant ativo.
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
                      {trip.id.slice(0, 8)}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {trip.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      {trip.plannedStartAt
                        ? new Date(trip.plannedStartAt).toLocaleString('pt-BR')
                        : '—'}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500 font-mono">
                      Mot: {trip.driverId ? trip.driverId.slice(0, 6) : '—'} | Veíc:{' '}
                      {trip.vehicleId ? trip.vehicleId.slice(0, 6) : '—'}
                    </td>
                    <td className="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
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
                        onClick={() => void runAction(trip.id, 'confirm')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-semibold"
                      >
                        <CheckSquare className="h-3.5 w-3.5" />
                        <span>Confirmar</span>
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
