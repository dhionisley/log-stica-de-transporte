'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Link2, Plus, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface WorkerItem {
  id: string;
  personId: string;
  fullName: string;
  preferredName?: string;
  documentRef: string;
  phone?: string;
  status: string;
}

interface HotelOption {
  id: string;
  commercialName: string;
}

interface EmploymentLink {
  id: string;
  employeeId: string;
  clientCompanyId: string;
  externalEmployeeCode?: string;
  status: string;
}

export default function WorkersPage() {
  const [workers, setWorkers] = useState<WorkerItem[]>([]);
  const [hotels, setHotels] = useState<HotelOption[]>([]);
  const [selectedFilterHotel, setSelectedFilterHotel] = useState('');
  const [employments, setEmployments] = useState<EmploymentLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Cadastro rápido de Trabalhador
  const [fullName, setFullName] = useState('');
  const [roleTag, setRoleTag] = useState('Camareira / Governança');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [initialHotelId, setInitialHotelId] = useState('');

  // Vincular trabalhador existente a mais um hotel
  const [linkWorkerId, setLinkWorkerId] = useState('');
  const [linkHotelId, setLinkHotelId] = useState('');

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [wRes, hRes] = await Promise.all([
        apiRequest<{ items?: WorkerItem[] }>('/workforce/employees').catch(() => ({ items: [] })),
        apiRequest<{ items?: HotelOption[] }>('/clients').catch(() => ({ items: [] })),
      ]);
      const workerList = wRes.items ?? [];
      const hotelList = hRes.items ?? [];
      setWorkers(workerList);
      setHotels(hotelList);

      const hotelToInspect = selectedFilterHotel || hotelList[0]?.id || '';
      if (!selectedFilterHotel && hotelToInspect) {
        setSelectedFilterHotel(hotelToInspect);
      }
      if (!initialHotelId && hotelList[0]?.id) {
        setInitialHotelId(hotelList[0].id);
      }
      if (!linkHotelId && hotelList[0]?.id) {
        setLinkHotelId(hotelList[0].id);
      }
      if (!linkWorkerId && workerList[0]?.id) {
        setLinkWorkerId(workerList[0].id);
      }

      if (hotelToInspect) {
        const empRes = await apiRequest<EmploymentLink[]>(
          `/workforce/employments?clientCompanyId=${encodeURIComponent(hotelToInspect)}`,
        ).catch(() => []);
        setEmployments(Array.isArray(empRes) ? empRes : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar trabalhadores');
    } finally {
      setLoading(false);
    }
  }, [selectedFilterHotel, initialHotelId, linkHotelId, linkWorkerId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const person = await apiRequest<{ id: string }>('/workforce/people', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          preferredName: roleTag.trim(),
          documentRef: cpf.replace(/\D/g, ''),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
        }),
      });
      const employee = await apiRequest<{ id: string }>('/workforce/employees', {
        method: 'POST',
        body: JSON.stringify({ personId: person.id, platformAccountStatus: 'LINKED' }),
      });

      if (initialHotelId) {
        await apiRequest('/workforce/employments', {
          method: 'POST',
          body: JSON.stringify({
            employeeId: employee.id,
            clientCompanyId: initialHotelId,
            externalEmployeeCode: roleTag.trim().slice(0, 24),
          }),
        });
      }

      setMessage(`Trabalhador "${fullName.trim()}" cadastrado e pronto para escalas nos hotéis.`);
      setFullName('');
      setCpf('');
      setPhone('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar trabalhador');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkToHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkWorkerId || !linkHotelId) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/workforce/employments', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: linkWorkerId,
          clientCompanyId: linkHotelId,
        }),
      });
      setMessage('Trabalhador autorizado a prestar serviço neste hotel (vínculo multi-hotel).');
      setSelectedFilterHotel(linkHotelId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao vincular trabalhador ao hotel');
    } finally {
      setSaving(false);
    }
  };

  const handleProvisionalAuth = async (employeeId: string) => {
    if (!selectedFilterHotel) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const validFrom = new Date().toISOString();
      const validTo = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
      await apiRequest('/workforce/provisional-authorizations', {
        method: 'POST',
        body: JSON.stringify({
          employeeId,
          clientCompanyId: selectedFilterHotel,
          validFrom,
          validTo,
          completedReason: 'Autorização temporária de 7 dias para cobertura de turno no hotel',
        }),
      });
      setMessage('Autorização provisória de 7 dias emitida para embarque e turno no hotel.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao emitir autorização provisória');
    } finally {
      setSaving(false);
    }
  };

  const workerNameById = (id: string) =>
    workers.find((w) => w.id === id)?.fullName ?? id.slice(0, 8);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Equipe Terceirizada • Vínculo Multi-Hotel
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Trabalhadores &amp; Vínculos</h1>
          <p className="text-sm text-slate-500 mt-1">
            Cadastre camareiras, garçons, cozinheiros, recepcionistas e auxiliares — cada trabalhador pode atender vários hotéis com total privacidade entre eles.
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleCreateWorker}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="h-4 w-4 text-amber-600" />
            <span>Cadastrar Trabalhador</span>
          </h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nome Completo</label>
            <input
              type="text"
              required
              placeholder="Ex.: Mariana Costa Oliveira"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Função no Hotel</label>
            <select
              value={roleTag}
              onChange={(e) => setRoleTag(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="Camareira / Governança">Camareira / Governança</option>
              <option value="Garçom / A&B">Garçom / Alimentos &amp; Bebidas</option>
              <option value="Auxiliar de Cozinha">Auxiliar de Cozinha</option>
              <option value="Recepcionista / Mensageiro">Recepcionista / Mensageiro</option>
              <option value="Manutenção / Limpeza">Manutenção / Limpeza</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">CPF</label>
              <input
                type="text"
                required
                placeholder="12345678901"
                value={cpf}
                onChange={(e) => setCpf(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">WhatsApp</label>
              <input
                type="text"
                placeholder="(21) 99999-0000"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Vincular ao Hotel (inicial)
            </label>
            <select
              value={initialHotelId}
              onChange={(e) => setInitialHotelId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Sem vínculo inicial</option>
              {hotels.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.commercialName}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold disabled:opacity-50"
          >
            {saving ? 'Salvando...' : 'Cadastrar Trabalhador'}
          </button>
        </form>

        <div className="lg:col-span-2 space-y-6">
          <form
            onSubmit={handleLinkToHotel}
            className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row items-end gap-3"
          >
            <div className="flex-1 w-full">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Liberar Trabalhador em Outro Hotel (Multi-Hotel)
              </label>
              <select
                value={linkWorkerId}
                onChange={(e) => setLinkWorkerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                <option value="">Selecione o trabalhador</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.fullName} ({w.preferredName ?? 'Equipe'})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 w-full">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel</label>
              <select
                value={linkHotelId}
                onChange={(e) => setLinkHotelId(e.target.value)}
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
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Vincular</span>
            </button>
          </form>

          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Users className="h-4 w-4 text-amber-600" />
                <span>Base de Trabalhadores ({workers.length})</span>
              </h2>
              {hotels.length > 0 && (
                <select
                  value={selectedFilterHotel}
                  onChange={(e) => setSelectedFilterHotel(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs bg-slate-50"
                >
                  {hotels.map((h) => (
                    <option key={h.id} value={h.id}>
                      Vínculos: {h.commercialName}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Trabalhador</th>
                    <th className="px-5 py-3">Função</th>
                    <th className="px-5 py-3">CPF / Contato</th>
                    <th className="px-5 py-3 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workers.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                        Nenhum trabalhador cadastrado ainda.
                      </td>
                    </tr>
                  ) : (
                    workers.map((w) => (
                      <tr key={w.id}>
                        <td className="px-5 py-3 font-medium text-slate-900">{w.fullName}</td>
                        <td className="px-5 py-3 text-xs text-slate-600">
                          {w.preferredName ?? 'Equipe Hoteleira'}
                        </td>
                        <td className="px-5 py-3 text-xs font-mono text-slate-500">
                          {w.documentRef} {w.phone ? `• ${w.phone}` : ''}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            disabled={saving || !selectedFilterHotel}
                            onClick={() => void handleProvisionalAuth(w.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            <span>Liberação 7d</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {employments.length > 0 && (
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 text-xs text-slate-600">
                <strong>Vinculados ao hotel selecionado ({employments.length}):</strong>{' '}
                {employments.map((e) => workerNameById(e.employeeId)).join(', ')}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
