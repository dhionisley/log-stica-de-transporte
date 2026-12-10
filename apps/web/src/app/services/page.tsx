'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Briefcase, CheckCircle2, Play, Plus, RefreshCw, XCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface WorkServiceRecord {
  id: string;
  clientCompanyId: string;
  employeeId: string;
  locationId: string;
  startsAt: string;
  endsAt: string;
  status: string;
  executionStatus?: string;
}

interface HotelOption {
  id: string;
  commercialName: string;
}

interface WorkerOption {
  id: string;
  fullName: string;
  preferredName?: string;
}

interface LocationOption {
  id: string;
  name: string;
  clientCompanyId?: string;
}

const STATUS_LABELS: Record<string, string> = {
  OFFERED: 'Aguardando Aceite',
  ACCEPTED: 'Aceito pelo Trabalhador',
  REFUSED: 'Recusado',
  EXPIRED: 'Prazo Expirado',
  CANCELLED: 'Cancelado',
  COMPLETED: 'Turno Concluído',
};

export default function ServicesPage() {
  const [services, setServices] = useState<WorkServiceRecord[]>([]);
  const [hotels, setHotels] = useState<HotelOption[]>([]);
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [hotelId, setHotelId] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [shiftPreset, setShiftPreset] = useState<'MANHA' | 'TARDE' | 'NOITE'>('MANHA');

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [sRes, hRes, wRes, lRes] = await Promise.all([
        apiRequest<{ items?: WorkServiceRecord[] } | WorkServiceRecord[]>('/work-services').catch(() => []),
        apiRequest<{ items?: HotelOption[] }>('/clients').catch(() => ({ items: [] })),
        apiRequest<{ items?: WorkerOption[] }>('/workforce/employees').catch(() => ({ items: [] })),
        apiRequest<{ items?: LocationOption[] }>('/locations').catch(() => ({ items: [] })),
      ]);
      setServices(Array.isArray(sRes) ? sRes : (sRes.items ?? []));
      const hList = hRes.items ?? [];
      const wList = wRes.items ?? [];
      const lList = lRes.items ?? [];
      setHotels(hList);
      setWorkers(wList);
      setLocations(lList);

      if (!hotelId && hList[0]?.id) setHotelId(hList[0].id);
      if (!workerId && wList[0]?.id) setWorkerId(wList[0].id);
      if (!locationId && lList[0]?.id) setLocationId(lList[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar serviços nos hotéis');
    } finally {
      setLoading(false);
    }
  }, [hotelId, workerId, locationId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hotelId || !workerId || !locationId) {
      setError('Selecione Hotel, Unidade/Local e Trabalhador.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const base = new Date();
      base.setDate(base.getDate() + 1);
      const startHour = shiftPreset === 'MANHA' ? 7 : shiftPreset === 'TARDE' ? 14 : 22;
      base.setHours(startHour, 0, 0, 0);
      const end = new Date(base.getTime() + 8 * 60 * 60_000);
      const deadline = new Date(base.getTime() - 2 * 60 * 60_000);

      await apiRequest('/work-services', {
        method: 'POST',
        body: JSON.stringify({
          clientCompanyId: hotelId,
          employeeId: workerId,
          locationId,
          startsAt: base.toISOString(),
          endsAt: end.toISOString(),
          acceptanceDeadline: deadline.toISOString(),
        }),
      });
      setMessage(
        `Turno (${shiftPreset}) enviado para aceite do trabalhador! Conflitos entre hotéis verificados automaticamente.`,
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Conflito detectado ou trabalhador sem vínculo com este hotel.',
      );
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (
    serviceId: string,
    action: 'accept' | 'refuse' | 'start' | 'complete',
  ) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (action === 'accept') {
        await apiRequest(`/work-services/${serviceId}/accept`, {
          method: 'POST',
          body: JSON.stringify({ source: 'WEB', reason: 'Aceito na escala' }),
        });
        setMessage('Serviço aceito e confirmado na escala do hotel.');
      } else if (action === 'refuse') {
        await apiRequest(`/work-services/${serviceId}/refuse`, {
          method: 'POST',
          body: JSON.stringify({ source: 'WEB', reason: 'Indisponibilidade informada' }),
        });
        setMessage('Serviço recusado. Escale outro trabalhador disponível.');
      } else if (action === 'start') {
        await apiRequest(`/work-services/${serviceId}/start`, {
          method: 'POST',
          body: JSON.stringify({ latitude: -22.9711, longitude: -43.1822 }),
        });
        setMessage('Turno iniciado no hotel (check-in registrado).');
      } else {
        await apiRequest(`/work-services/${serviceId}/complete-execution`, {
          method: 'POST',
          body: JSON.stringify({ latitude: -22.9711, longitude: -43.1822 }),
        });
        setMessage('Turno finalizado no hotel! Trabalhador liberado para a van de retorno.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível executar esta ação');
    } finally {
      setBusy(false);
    }
  };

  const getHotelName = (id: string) =>
    hotels.find((h) => h.id === id)?.commercialName ?? id.slice(0, 8);
  const getWorkerName = (id: string) =>
    workers.find((w) => w.id === id)?.fullName ?? id.slice(0, 8);
  const getLocationName = (id: string) =>
    locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Escalas, Aceite do Trabalhador &amp; Check-in no Hotel
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Serviços nos Hotéis</h1>
          <p className="text-sm text-slate-500 mt-1">
            Programe turnos para cada trabalhador no hotel. O sistema impede choques de horário e valida tempo de deslocamento entre hotéis diferentes.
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
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          {message}
        </div>
      )}

      <form
        onSubmit={handleCreateService}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel</label>
          <select
            required
            value={hotelId}
            onChange={(e) => setHotelId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Selecione o hotel</option>
            {hotels.map((h) => (
              <option key={h.id} value={h.id}>
                {h.commercialName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Unidade / Portaria</label>
          <select
            required
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Selecione o local</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Trabalhador</label>
          <select
            required
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Selecione o trabalhador</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.fullName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Turno (Amanhã • 8h)</label>
          <select
            value={shiftPreset}
            onChange={(e) => setShiftPreset(e.target.value as 'MANHA' | 'TARDE' | 'NOITE')}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="MANHA">Manhã (07h – 15h)</option>
            <option value="TARDE">Tarde (14h – 22h)</option>
            <option value="NOITE">Noturno (22h – 06h)</option>
          </select>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          <span>Escalar Turno</span>
        </button>
      </form>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {services.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <Briefcase className="h-8 w-8 mx-auto text-slate-400 mb-2" />
            <p className="text-sm font-medium text-slate-700">Nenhum serviço escalado ainda</p>
            <p className="text-xs mt-1">
              Escolha um hotel, unidade e trabalhador acima para enviar a primeira escala.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Trabalhador</th>
                  <th className="px-5 py-3">Hotel / Local</th>
                  <th className="px-5 py-3">Horário do Turno</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {services.map((svc) => (
                  <tr key={svc.id}>
                    <td className="px-5 py-3.5 font-semibold text-slate-900">
                      {getWorkerName(svc.employeeId)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      <span className="font-medium text-slate-800 block">
                        {getHotelName(svc.clientCompanyId)}
                      </span>
                      <span>{getLocationName(svc.locationId)}</span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      {new Date(svc.startsAt).toLocaleString('pt-BR')} →{' '}
                      {new Date(svc.endsAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        {STATUS_LABELS[svc.status] ?? svc.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                      {svc.status === 'OFFERED' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runAction(svc.id, 'accept')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Aceitar</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runAction(svc.id, 'refuse')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Recusar</span>
                          </button>
                        </>
                      )}
                      {svc.status === 'ACCEPTED' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runAction(svc.id, 'start')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>Check-in Hotel</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runAction(svc.id, 'complete')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold"
                          >
                            <span>Encerrar Turno</span>
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
