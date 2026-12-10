'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardList, Plus, RefreshCw, Send, XCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface TransportRequestItem {
  id: string;
  clientCompanyId: string;
  status: string;
  currentVersionNo: number;
  requestedPickupAt?: string;
  requestedArrivalAt?: string;
  passengers?: Array<{ employeeId: string }>;
}

interface HotelOption {
  id: string;
  commercialName: string;
}

interface WorkerOption {
  id: string;
  fullName: string;
}

interface LocationOption {
  id: string;
  name: string;
}

const REQUEST_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Rascunho',
  SUBMITTED: 'Aguardando Aprovação',
  CONFIRMED: 'Confirmado para Rota',
  REJECTED: 'Recusado',
  CANCELLED: 'Cancelado',
};

export default function RequestsPage() {
  const [requests, setRequests] = useState<TransportRequestItem[]>([]);
  const [hotels, setHotels] = useState<HotelOption[]>([]);
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [hotelId, setHotelId] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [pickupLocationId, setPickupLocationId] = useState('');
  const [destinationLocationId, setDestinationLocationId] = useState('');

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [rRes, hRes, wRes, lRes] = await Promise.all([
        apiRequest<{ items?: TransportRequestItem[] } | TransportRequestItem[]>('/transport-requests').catch(() => []),
        apiRequest<{ items?: HotelOption[] }>('/clients').catch(() => ({ items: [] })),
        apiRequest<{ items?: WorkerOption[] }>('/workforce/employees').catch(() => ({ items: [] })),
        apiRequest<{ items?: LocationOption[] }>('/locations').catch(() => ({ items: [] })),
      ]);
      setRequests(Array.isArray(rRes) ? rRes : (rRes.items ?? []));
      const hList = hRes.items ?? [];
      const wList = wRes.items ?? [];
      const lList = lRes.items ?? [];
      setHotels(hList);
      setWorkers(wList);
      setLocations(lList);

      if (!hotelId && hList[0]?.id) setHotelId(hList[0].id);
      if (!workerId && wList[0]?.id) setWorkerId(wList[0].id);
      if (!pickupLocationId && lList[0]?.id) setPickupLocationId(lList[0].id);
      if (!destinationLocationId && (lList[1]?.id ?? lList[0]?.id)) {
        setDestinationLocationId(lList[1]?.id ?? lList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar pedidos de transporte');
    } finally {
      setLoading(false);
    }
  }, [hotelId, workerId, pickupLocationId, destinationLocationId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hotelId || !workerId) {
      setError('Selecione o hotel e pelo menos um trabalhador para o pedido.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const pickupAt = new Date(Date.now() + 2 * 60 * 60_000);
      const arrivalAt = new Date(pickupAt.getTime() + 45 * 60_000);
      await apiRequest('/transport-requests', {
        method: 'POST',
        body: JSON.stringify({
          clientCompanyId: hotelId,
          requestedPickupAt: pickupAt.toISOString(),
          requestedArrivalAt: arrivalAt.toISOString(),
          ...(pickupLocationId ? { pickupLocationId } : {}),
          ...(destinationLocationId ? { destinationLocationId } : {}),
          passengers: [{ employeeId: workerId }],
        }),
      });
      setMessage('Pedido de transporte criado! Envie e confirme para montar a rota da van.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar pedido de transporte');
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (
    req: TransportRequestItem,
    action: 'submit' | 'confirm' | 'reject',
  ) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (action === 'submit') {
        await apiRequest(`/transport-requests/${req.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        setMessage('Pedido enviado para aprovação da operação.');
      } else if (action === 'confirm') {
        await apiRequest(`/transport-requests/${req.id}/confirm`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersionNo: req.currentVersionNo ?? 1 }),
        });
        setMessage('Pedido confirmado! Pronto para alocação de van em Rotas & Embarques.');
      } else {
        await apiRequest(`/transport-requests/${req.id}/reject`, {
          method: 'POST',
          body: JSON.stringify({
            expectedVersionNo: req.currentVersionNo ?? 1,
            reason: 'Horário ajustado em outro pedido do hotel',
          }),
        });
        setMessage('Pedido recusado.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao atualizar status do pedido');
    } finally {
      setBusy(false);
    }
  };

  const getHotelName = (id: string) =>
    hotels.find((h) => h.id === id)?.commercialName ?? id.slice(0, 8);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Solicitações de Busca &amp; Retorno de Equipes
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Pedidos dos Hotéis</h1>
          <p className="text-sm text-slate-500 mt-1">
            Receba e aprove solicitações de transporte dos hotéis para levar e buscar trabalhadores nos turnos.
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
        onSubmit={handleCreateRequest}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel Solicitante</label>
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
          <label className="block text-xs font-semibold text-slate-700 mb-1">Trabalhador</label>
          <select
            required
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Selecione</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.fullName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Ponto de Busca</label>
          <select
            value={pickupLocationId}
            onChange={(e) => setPickupLocationId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Opcional</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel de Destino</label>
          <select
            value={destinationLocationId}
            onChange={(e) => setDestinationLocationId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">Opcional</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          <span>Criar Pedido</span>
        </button>
      </form>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {requests.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <ClipboardList className="h-8 w-8 mx-auto text-slate-400 mb-2" />
            <p className="text-sm font-medium text-slate-700">Nenhum pedido de transporte aberto</p>
            <p className="text-xs mt-1">
              Crie uma solicitação de busca/retorno de trabalhadores para os hotéis acima.
            </p>
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Hotel</th>
                <th className="px-5 py-3">Versão</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map((req) => (
                <tr key={req.id}>
                  <td className="px-5 py-3.5 font-semibold text-slate-900">
                    {getHotelName(req.clientCompanyId)}
                  </td>
                  <td className="px-5 py-3.5 text-xs font-mono text-slate-500">
                    v{req.currentVersionNo ?? 1}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                      {REQUEST_STATUS_LABELS[req.status] ?? req.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right space-x-1.5">
                    {req.status === 'DRAFT' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTransition(req, 'submit')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Enviar</span>
                      </button>
                    )}
                    {req.status === 'SUBMITTED' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTransition(req, 'confirm')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Confirmar</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTransition(req, 'reject')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Recusar</span>
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
