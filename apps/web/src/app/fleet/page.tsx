'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Bus, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

type FleetTab = 'vehicles' | 'drivers' | 'clients';

interface VehicleItem {
  id: string;
  plate: string;
  model?: string;
  seatCapacity?: number;
  operationalStatus?: string;
}

interface DriverItem {
  id: string;
  licenseNumber?: string;
  licenseCategory?: string;
  status?: string;
}

interface ClientItem {
  id: string;
  legalName?: string;
  tradeName?: string;
  taxId?: string;
  status?: string;
}

export default function FleetPage() {
  const [tab, setTab] = useState<FleetTab>('vehicles');
  const [vehicles, setVehicles] = useState<VehicleItem[]>([]);
  const [drivers, setDrivers] = useState<DriverItem[]>([]);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [vRes, dRes, cRes] = await Promise.all([
        apiRequest<VehicleItem[] | { items?: VehicleItem[] }>('/fleet/vehicles').catch(() => []),
        apiRequest<DriverItem[] | { items?: DriverItem[] }>('/workforce/drivers').catch(() => []),
        apiRequest<ClientItem[] | { items?: ClientItem[] }>('/clients').catch(() => []),
      ]);
      setVehicles(Array.isArray(vRes) ? vRes : (vRes.items ?? []));
      setDrivers(Array.isArray(dRes) ? dRes : (dRes.items ?? []));
      setClients(Array.isArray(cRes) ? cRes : (cRes.items ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar cadastros');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleComplianceSweep = async () => {
    if (!getSession()?.tenantId) return;
    setSweeping(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        results?: Array<{ details?: { totalDocuments?: number; expiredCount?: number; blockedVehicles?: number } }>;
      }>('/runtime/workers/compliance-sweep', { method: 'POST', body: JSON.stringify({}) });
      const d = res.results?.[0]?.details;
      setMessage(
        `Varredura documental concluída: ${d?.totalDocuments ?? 0} documentos auditados, ${d?.expiredCount ?? 0} vencidos, ${d?.blockedVehicles ?? 0} veículos bloqueados.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro na varredura documental');
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
            Cadastros Estruturantes & Elegibilidade
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Frota, Motoristas & Clientes</h1>
          <p className="text-sm text-slate-500 mt-1">
            Controle de elegibilidade operacional, conformidade documental e empresas contratantes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleComplianceSweep()}
            disabled={sweeping}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{sweeping ? 'Auditando...' : 'Varredura Documental'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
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

      <div className="flex gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'vehicles', label: `Veículos (${vehicles.length})`, icon: Bus },
          { key: 'drivers', label: `Motoristas (${drivers.length})`, icon: UserCheck },
          { key: 'clients', label: `Clientes (${clients.length})`, icon: Building2 },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as FleetTab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {tab === 'vehicles' && (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Placa</th>
                <th className="px-5 py-3">Modelo</th>
                <th className="px-5 py-3">Capacidade</th>
                <th className="px-5 py-3">Status Operacional</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {vehicles.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                    Nenhum veículo cadastrado para o tenant ativo.
                  </td>
                </tr>
              ) : (
                vehicles.map((v) => (
                  <tr key={v.id}>
                    <td className="px-5 py-3 font-mono font-semibold text-slate-900">{v.plate}</td>
                    <td className="px-5 py-3 text-slate-700">{v.model ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{v.seatCapacity ?? '—'} lugares</td>
                    <td className="px-5 py-3">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {v.operationalStatus ?? 'AVAILABLE'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'drivers' && (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">ID Motorista</th>
                <th className="px-5 py-3">CNH</th>
                <th className="px-5 py-3">Categoria</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {drivers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                    Nenhum motorista cadastrado para o tenant ativo.
                  </td>
                </tr>
              ) : (
                drivers.map((d) => (
                  <tr key={d.id}>
                    <td className="px-5 py-3 font-mono text-xs text-slate-700">{d.id.slice(0, 12)}</td>
                    <td className="px-5 py-3 font-mono text-slate-900">{d.licenseNumber ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-700">{d.licenseCategory ?? '—'}</td>
                    <td className="px-5 py-3">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {d.status ?? 'ACTIVE'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === 'clients' && (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Razão Social</th>
                <th className="px-5 py-3">Nome Fantasia</th>
                <th className="px-5 py-3">CNPJ / Tax ID</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {clients.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                    Nenhuma empresa cliente cadastrada para o tenant ativo.
                  </td>
                </tr>
              ) : (
                clients.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{c.legalName ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-700">{c.tradeName ?? '—'}</td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-600">{c.taxId ?? '—'}</td>
                    <td className="px-5 py-3">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {c.status ?? 'ACTIVE'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
