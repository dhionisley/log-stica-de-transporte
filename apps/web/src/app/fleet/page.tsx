'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Bus, Plus, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

type FleetTab = 'vehicles' | 'drivers' | 'clients';

interface VehicleItem {
  id: string;
  fleetCode: string;
  plate: string;
  category?: string;
  capacity?: number;
  operationalStatus?: string;
}

interface DriverItem {
  id: string;
  personId?: string;
  licenseNumber?: string;
  licenseCategory?: string;
  status?: string;
}

interface ClientItem {
  id: string;
  legalName?: string;
  commercialName?: string;
  taxId?: string;
  status?: string;
}

export default function FleetPage() {
  const [tab, setTab] = useState<FleetTab>('vehicles');
  const [vehicles, setVehicles] = useState<VehicleItem[]>([]);
  const [drivers, setDrivers] = useState<DriverItem[]>([]);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Form Veículo
  const [fleetCode, setFleetCode] = useState('VAN-01');
  const [plate, setPlate] = useState('BRA2E19');
  const [category, setCategory] = useState<'CAR' | 'VAN' | 'MINIBUS' | 'BUS'>('VAN');
  const [capacity, setCapacity] = useState(15);

  // Form Motorista (Pessoa + CNH em 1 fluxo)
  const [driverName, setDriverName] = useState('');
  const [driverCpf, setDriverCpf] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseCategory, setLicenseCategory] = useState<'B' | 'C' | 'D' | 'E'>('D');

  // Form Empresa Cliente
  const [legalName, setLegalName] = useState('');
  const [commercialName, setCommercialName] = useState('');
  const [taxId, setTaxId] = useState('');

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

  const handleCreateVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/fleet/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          fleetCode: fleetCode.trim().toUpperCase(),
          plate: plate.trim().toUpperCase(),
          category,
          capacity: Number(capacity),
          odometerKm: 0,
        }),
      });
      setMessage(`Veículo ${plate.toUpperCase()} (${fleetCode.toUpperCase()}) cadastrado com sucesso.`);
      setFleetCode(`VAN-${Math.floor(10 + Math.random() * 89)}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar veículo');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const person = await apiRequest<{ id: string }>('/workforce/people', {
        method: 'POST',
        body: JSON.stringify({
          fullName: driverName.trim(),
          documentRef: driverCpf.replace(/\D/g, ''),
        }),
      });
      const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      await apiRequest('/workforce/drivers', {
        method: 'POST',
        body: JSON.stringify({
          personId: person.id,
          licenseNumber: licenseNumber.trim(),
          licenseCategory,
          licenseExpiresAt: expiresAt,
        }),
      });
      setMessage(`Motorista ${driverName.trim()} (CNH ${licenseCategory}) cadastrado com sucesso.`);
      setDriverName('');
      setDriverCpf('');
      setLicenseNumber('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar motorista');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/clients', {
        method: 'POST',
        body: JSON.stringify({
          legalName: legalName.trim(),
          commercialName: (commercialName.trim() || legalName.trim()),
          taxId: taxId.replace(/\D/g, ''),
        }),
      });
      setMessage(`Empresa cliente "${legalName.trim()}" cadastrada com sucesso.`);
      setLegalName('');
      setCommercialName('');
      setTaxId('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar cliente');
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplianceSweep = async () => {
    if (!getSession()?.tenantId) return;
    setSweeping(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{
        results?: Array<{
          details?: { totalDocuments?: number; expiredCount?: number; blockedVehicles?: number };
        }>;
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
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Vans, Ônibus &amp; Motoristas Habilitados
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Vans &amp; Motoristas</h1>
          <p className="text-sm text-slate-500 mt-1">
            Cadastre os veículos que transportam os trabalhadores até os hotéis, gerencie motoristas com CNH e audite vencimentos.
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

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'vehicles', label: `Vans / Veículos (${vehicles.length})`, icon: Bus },
          { key: 'drivers', label: `Motoristas (${drivers.length})`, icon: UserCheck },
          { key: 'clients', label: `Hotéis (${clients.length})`, icon: Building2 },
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

      {tab === 'vehicles' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateVehicle}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-blue-600" />
              <span>Novo Veículo</span>
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Código de Frota</label>
              <input
                type="text"
                required
                value={fleetCode}
                onChange={(e) => setFleetCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Placa (Mercosul)</label>
              <input
                type="text"
                required
                placeholder="BRA2E19"
                value={plate}
                onChange={(e) => setPlate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Categoria</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as 'CAR' | 'VAN' | 'MINIBUS' | 'BUS')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="CAR">CAR</option>
                  <option value="VAN">VAN</option>
                  <option value="MINIBUS">MINIBUS</option>
                  <option value="BUS">BUS</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Lugares</label>
                <input
                  type="number"
                  min={1}
                  max={80}
                  required
                  value={capacity}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? 'Salvando...' : 'Cadastrar Veículo'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Placa</th>
                  <th className="px-5 py-3">Frota</th>
                  <th className="px-5 py-3">Categoria / Lugares</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vehicles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                      Nenhum veículo cadastrado ainda. Use o formulário ao lado para adicionar o primeiro.
                    </td>
                  </tr>
                ) : (
                  vehicles.map((v) => (
                    <tr key={v.id}>
                      <td className="px-5 py-3 font-mono font-semibold text-slate-900">{v.plate}</td>
                      <td className="px-5 py-3 font-mono text-xs text-slate-700">{v.fleetCode}</td>
                      <td className="px-5 py-3 text-slate-600">
                        {v.category ?? 'VAN'} • {v.capacity ?? '—'} lugares
                      </td>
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
          </div>
        </div>
      )}

      {tab === 'drivers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateDriver}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-blue-600" />
              <span>Novo Motorista</span>
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nome Completo</label>
              <input
                type="text"
                required
                placeholder="Carlos Eduardo Silva"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">CPF (11 dígitos)</label>
              <input
                type="text"
                required
                placeholder="12345678901"
                value={driverCpf}
                onChange={(e) => setDriverCpf(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Número CNH</label>
                <input
                  type="text"
                  required
                  placeholder="98765432100"
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Categoria</label>
                <select
                  value={licenseCategory}
                  onChange={(e) => setLicenseCategory(e.target.value as 'B' | 'C' | 'D' | 'E')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="B">B</option>
                  <option value="C">C</option>
                  <option value="D">D</option>
                  <option value="E">E</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? 'Salvando...' : 'Cadastrar Motorista'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">ID</th>
                  <th className="px-5 py-3">CNH</th>
                  <th className="px-5 py-3">Categoria</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {drivers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                      Nenhum motorista cadastrado ainda.
                    </td>
                  </tr>
                ) : (
                  drivers.map((d) => (
                    <tr key={d.id}>
                      <td className="px-5 py-3 font-mono text-xs text-slate-700">{d.id.slice(0, 8)}</td>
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
          </div>
        </div>
      )}

      {tab === 'clients' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateClient}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-blue-600" />
              <span>Nova Empresa Cliente</span>
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Razão Social</label>
              <input
                type="text"
                required
                placeholder="Indústria Metalúrgica Alfa S/A"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nome Fantasia</label>
              <input
                type="text"
                placeholder="Alfa Industrial"
                value={commercialName}
                onChange={(e) => setCommercialName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">CNPJ (14 dígitos)</label>
              <input
                type="text"
                required
                placeholder="12345678000199"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? 'Salvando...' : 'Cadastrar Empresa Cliente'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Razão Social</th>
                  <th className="px-5 py-3">Nome Fantasia</th>
                  <th className="px-5 py-3">CNPJ</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clients.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                      Nenhuma empresa cliente cadastrada ainda.
                    </td>
                  </tr>
                ) : (
                  clients.map((c) => (
                    <tr key={c.id}>
                      <td className="px-5 py-3 font-medium text-slate-900">{c.legalName ?? '—'}</td>
                      <td className="px-5 py-3 text-slate-700">{c.commercialName ?? '—'}</td>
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
          </div>
        </div>
      )}
    </div>
  );
}
