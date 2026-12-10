'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, MapPin, Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface HotelClient {
  id: string;
  legalName: string;
  commercialName: string;
  taxId: string;
  status: string;
}

interface HotelLocation {
  id: string;
  clientCompanyId?: string;
  name: string;
  locationType: string;
  geofenceRadiusMeters?: number;
  addressStructured?: {
    street?: string;
    number?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
}

export default function HotelsPage() {
  const [hotels, setHotels] = useState<HotelClient[]>([]);
  const [locations, setLocations] = useState<HotelLocation[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Novo Hotel
  const [commercialName, setCommercialName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [taxId, setTaxId] = useState('');

  // Nova Unidade / Ponto de Coleta
  const [selectedHotelId, setSelectedHotelId] = useState('');
  const [locName, setLocName] = useState('');
  const [locType, setLocType] = useState<'CLIENT_SITE' | 'PASSENGER_PICKUP'>('CLIENT_SITE');
  const [street, setStreet] = useState('Av. Beira Mar');
  const [number, setNumber] = useState('1500');
  const [neighborhood, setNeighborhood] = useState('Orla');
  const [city, setCity] = useState('Rio de Janeiro');
  const [stateUf, setStateUf] = useState('RJ');
  const [postalCode, setPostalCode] = useState('22021001');
  const [radiusMeters, setRadiusMeters] = useState(200);

  const loadData = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const [hRes, lRes] = await Promise.all([
        apiRequest<{ items?: HotelClient[] } | HotelClient[]>('/clients'),
        apiRequest<{ items?: HotelLocation[] } | HotelLocation[]>('/locations').catch(() => []),
      ]);
      const hotelList = Array.isArray(hRes) ? hRes : (hRes.items ?? []);
      const locList = Array.isArray(lRes) ? lRes : (lRes.items ?? []);
      setHotels(hotelList);
      setLocations(locList);
      if (!selectedHotelId && hotelList[0]?.id) {
        setSelectedHotelId(hotelList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar hotéis e unidades');
    } finally {
      setLoading(false);
    }
  }, [selectedHotelId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const created = await apiRequest<HotelClient>('/clients', {
        method: 'POST',
        body: JSON.stringify({
          commercialName: commercialName.trim(),
          legalName: (legalName.trim() || `${commercialName.trim()} Hotelaria Ltda`),
          taxId: taxId.replace(/\D/g, ''),
        }),
      });
      setMessage(`Hotel "${created.commercialName}" cadastrado com sucesso.`);
      setCommercialName('');
      setLegalName('');
      setTaxId('');
      setSelectedHotelId(created.id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar hotel');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/locations', {
        method: 'POST',
        body: JSON.stringify({
          ...(locType === 'CLIENT_SITE' && selectedHotelId ? { clientCompanyId: selectedHotelId } : {}),
          name: locName.trim(),
          locationType: locType,
          addressStructured: {
            street: street.trim(),
            number: number.trim(),
            neighborhood: neighborhood.trim(),
            city: city.trim(),
            state: stateUf.trim().toUpperCase(),
            postalCode: postalCode.replace(/\D/g, ''),
          },
          point: {
            latitude: locType === 'CLIENT_SITE' ? -22.9711 : -22.9068,
            longitude: locType === 'CLIENT_SITE' ? -43.1822 : -43.1729,
          },
          geofenceRadiusMeters: Number(radiusMeters),
        }),
      });
      setMessage(`Local "${locName.trim()}" cadastrado com área de check-in de ${radiusMeters}m.`);
      setLocName('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar local/unidade');
    } finally {
      setSaving(false);
    }
  };

  const hotelNameById = (id?: string) =>
    hotels.find((h) => h.id === id)?.commercialName ?? 'Ponto Geral de Embarque';

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600">
            Hotéis Parceiros &amp; Pontos de Encontro
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Hotéis &amp; Unidades</h1>
          <p className="text-sm text-slate-500 mt-1">
            Cadastre os hotéis contratantes, as unidades onde os trabalhadores prestam serviço (com raio de check-in) e os pontos de embarque.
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateHotel}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Building2 className="h-4 w-4 text-amber-600" />
            <span>Cadastrar Novo Hotel Contratante</span>
          </h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nome do Hotel</label>
            <input
              type="text"
              required
              placeholder="Ex.: Grand Hotel Atlântico"
              value={commercialName}
              onChange={(e) => setCommercialName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Razão Social</label>
              <input
                type="text"
                placeholder="Atlântico Hotelaria S/A"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">CNPJ (14 dígitos)</label>
              <input
                type="text"
                required
                placeholder="45123987000155"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Cadastrar Hotel</span>
          </button>
        </form>

        <form
          onSubmit={handleCreateLocation}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <MapPin className="h-4 w-4 text-blue-600" />
            <span>Cadastrar Unidade do Hotel ou Ponto de Coleta</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Local</label>
              <select
                value={locType}
                onChange={(e) => setLocType(e.target.value as 'CLIENT_SITE' | 'PASSENGER_PICKUP')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="CLIENT_SITE">Unidade / Endereço do Hotel</option>
                <option value="PASSENGER_PICKUP">Ponto de Encontro (Coleta)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hotel Vinculado</label>
              <select
                value={selectedHotelId}
                onChange={(e) => setSelectedHotelId(e.target.value)}
                disabled={locType !== 'CLIENT_SITE'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
              >
                <option value="">Selecione o hotel</option>
                {hotels.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.commercialName}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nome do Local</label>
              <input
                type="text"
                required
                placeholder="Ex.: Portaria de Serviço — Grand Hotel"
                value={locName}
                onChange={(e) => setLocName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Raio Check-in (m)</label>
              <input
                type="number"
                min={50}
                max={2000}
                value={radiusMeters}
                onChange={(e) => setRadiusMeters(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              placeholder="Rua / Av."
              value={street}
              onChange={(e) => setStreet(e.target.value)}
              className="col-span-2 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Nº"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Bairro"
              value={neighborhood}
              onChange={(e) => setNeighborhood(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Cidade"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <div className="grid grid-cols-2 gap-1">
              <input
                type="text"
                required
                maxLength={2}
                placeholder="UF"
                value={stateUf}
                onChange={(e) => setStateUf(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs uppercase"
              />
              <input
                type="text"
                required
                placeholder="CEP"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Salvar Unidade / Ponto</span>
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 font-semibold text-sm text-slate-900">
            Hotéis Contratantes ({hotels.length})
          </div>
          <div className="divide-y divide-slate-100">
            {hotels.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhum hotel cadastrado ainda.
              </p>
            ) : (
              hotels.map((h) => (
                <div key={h.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm text-slate-900">{h.commercialName}</p>
                    <p className="text-xs text-slate-500">
                      {h.legalName} • CNPJ {h.taxId}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {h.status === 'ACTIVE' ? 'Ativo' : h.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 font-semibold text-sm text-slate-900">
            Unidades de Hotéis &amp; Pontos de Embarque ({locations.length})
          </div>
          <div className="divide-y divide-slate-100">
            {locations.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhuma unidade ou ponto cadastrado ainda.
              </p>
            ) : (
              locations.map((loc) => (
                <div key={loc.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm text-slate-900">{loc.name}</p>
                    <p className="text-xs text-slate-500">
                      {hotelNameById(loc.clientCompanyId)} •{' '}
                      {loc.addressStructured?.street ?? ''} {loc.addressStructured?.number ?? ''}{' '}
                      {loc.addressStructured?.city ? `— ${loc.addressStructured.city}` : ''}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                    {loc.locationType === 'CLIENT_SITE' ? 'Hotel' : 'Ponto de Coleta'}
                    {loc.geofenceRadiusMeters ? ` • ${loc.geofenceRadiusMeters}m` : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
