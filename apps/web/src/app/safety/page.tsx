'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import { getSession } from '../../lib/session';

interface OccurrenceRecord {
  id: string;
  category: string;
  severity: string;
  status: string;
  description: string;
  createdAt?: string;
}

interface EmergencyRecord {
  id: string;
  status: string;
  priority: string;
  initiatorType: string;
  activatedAt?: string;
}

export default function SafetyPage() {
  const [occurrences, setOccurrences] = useState<OccurrenceRecord[]>([]);
  const [lastEmergency, setLastEmergency] = useState<EmergencyRecord | null>(null);
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadOccurrences = useCallback(async () => {
    if (!getSession()?.tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<OccurrenceRecord[] | { items?: OccurrenceRecord[] }>(
        '/occurrences',
      );
      setOccurrences(Array.isArray(data) ? data : (data.items ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar ocorrências');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOccurrences();
  }, [loadOccurrences]);

  const handleOpenOccurrence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) return;
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/occurrences', {
        method: 'POST',
        body: JSON.stringify({
          category: 'OPERATIONAL_INCIDENT',
          severity,
          description: description.trim(),
        }),
      });
      setDescription('');
      setMessage('Ocorrência registrada com auditoria e propagação ao Outbox.');
      await loadOccurrences();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar ocorrência');
    }
  };

  const handleTriggerSos = async () => {
    const session = getSession();
    if (!session?.tenantId) return;
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<EmergencyRecord>('/emergencies/sos', {
        method: 'POST',
        body: JSON.stringify({
          clientEventId: crypto.randomUUID(),
          initiatorType: 'OPERATOR',
          initiatorId: session.actorId ?? session.tenantId,
          latitude: -23.55052,
          longitude: -46.633308,
          notes: 'Acionamento prioritário via painel CCO Web',
        }),
      });
      setLastEmergency(res);
      setMessage(`Emergência SOS ${res.id.slice(0, 8)} ativada com prioridade CRITICAL.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao acionar emergência SOS');
    }
  };

  const handleAcknowledgeSos = async (emergencyId: string) => {
    setError(null);
    try {
      const updated = await apiRequest<EmergencyRecord>(`/emergencies/${emergencyId}/acknowledge`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Reconhecido pela Central de Operações Web' }),
      });
      setLastEmergency(updated);
      setMessage(`SOS ${emergencyId.slice(0, 8)} reconhecido pela central.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao reconhecer SOS');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-red-600">
            Safety, SOS Crítico & Contingência
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Segurança & Emergências SOS</h1>
          <p className="text-sm text-slate-500 mt-1">
            Canal com rate-limit isolado (`SOS_CRITICAL`), idempotência concorrente e notificação imediata.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleTriggerSos()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-sm"
          >
            <AlertOctagon className="h-4 w-4" />
            <span>Acionar SOS Crítico</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOccurrences()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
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

      {lastEmergency && (
        <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-6 w-6 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-red-900">
                Emergência Ativa • {lastEmergency.id.slice(0, 8)} ({lastEmergency.status})
              </h2>
              <p className="text-xs text-red-800 mt-1">
                Prioridade: {lastEmergency.priority} • Origem: {lastEmergency.initiatorType}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleAcknowledgeSos(lastEmergency.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold shrink-0"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Reconhecer SOS (ACK)</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleOpenOccurrence}
          className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900">Registrar Nova Ocorrência</h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Severidade</label>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Descrição</label>
            <textarea
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva o incidente operacional, desvio ou necessidade de apoio..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            Registrar Ocorrência
          </button>
        </form>

        <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              Ocorrências Registradas ({occurrences.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {occurrences.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhuma ocorrência aberta para o tenant ativo.
              </p>
            ) : (
              occurrences.map((occ) => (
                <div key={occ.id} className="px-6 py-4 flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">{occ.category}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        {occ.severity}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {occ.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{occ.description}</p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    {occ.id.slice(0, 8)}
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
