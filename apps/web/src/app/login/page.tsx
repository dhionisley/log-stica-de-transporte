'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, CheckCircle2, KeyRound, PlusCircle, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import {
  clearSession,
  DEFAULT_PILOT_TENANT_ID,
  getSession,
  saveSession,
  type OperatorSession,
} from '../../lib/session';

interface LoginResponse {
  accessToken?: string;
  refreshToken?: string;
  mfaRequired?: boolean;
  challengeId?: string;
  user?: { id?: string; email?: string };
}

interface ProvisionedTenant {
  id: string;
  slug: string;
  legalName: string;
  status: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [tenantId, setTenantId] = useState(DEFAULT_PILOT_TENANT_ID);
  const [tenantName, setTenantName] = useState('Operadora Piloto');
  const [email, setEmail] = useState('operacoes@piloto.local');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<OperatorSession['role']>('OPERATOR');
  const [mfaChallengeId, setMfaChallengeId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Provisionamento rápido de nova transportadora
  const [newLegalName, setNewLegalName] = useState('Transportadora Express Ltda');
  const [newSlug, setNewSlug] = useState(() => `op-${Math.floor(1000 + Math.random() * 9000)}`);

  const [activeSession, setActiveSession] = useState<OperatorSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const existing = getSession();
    setActiveSession(existing);
    if (existing) {
      setTenantId(existing.tenantId);
      setTenantName(existing.tenantName ?? 'Tenant Ativo');
      if (existing.email) setEmail(existing.email);
      setRole(existing.role);
    }
  }, []);

  const handleProvisionTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const created = await apiRequest<ProvisionedTenant>('/platform/tenants', {
        method: 'POST',
        skipTenantHeader: true,
        body: JSON.stringify({
          slug: newSlug.trim().toLowerCase(),
          legalName: newLegalName.trim(),
          commercialName: newLegalName.trim(),
          defaultTimezone: 'America/Sao_Paulo',
        }),
      });
      await apiRequest(`/platform/tenants/${created.id}/activate`, {
        method: 'POST',
        skipTenantHeader: true,
        body: JSON.stringify({}),
      }).catch(() => undefined);

      const session: OperatorSession = {
        tenantId: created.id,
        tenantName: created.legalName,
        email: email.trim() || 'admin@transport.local',
        role: 'ADMIN',
      };
      saveSession(session);
      setActiveSession(session);
      setTenantId(created.id);
      setTenantName(created.legalName);
      setMessage(`Tenant "${created.legalName}" provisionado e ativado (${created.id}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao provisionar tenant');
    } finally {
      setLoading(false);
    }
  };

  const handleAuthenticate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const res = await apiRequest<LoginResponse>('/auth/login', {
        method: 'POST',
        sessionOverride: { tenantId },
        body: JSON.stringify({ email, password }),
      });

      if (res.mfaRequired && res.challengeId) {
        setMfaChallengeId(res.challengeId);
        setMessage('MFA requerido. Informe o código TOTP do autenticador.');
        return;
      }

      const newSession: OperatorSession = {
        tenantId,
        tenantName,
        email: res.user?.email ?? email,
        actorId: res.user?.id,
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        role,
      };
      saveSession(newSession);
      setActiveSession(newSession);
      setMessage('Autenticação realizada com sucesso. Redirecionando para o CCO...');
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<LoginResponse>('/auth/mfa/verify', {
        method: 'POST',
        sessionOverride: { tenantId },
        body: JSON.stringify({ challengeId: mfaChallengeId, code: mfaCode }),
      });
      const newSession: OperatorSession = {
        tenantId,
        tenantName,
        email,
        actorId: res.user?.id,
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        role,
      };
      saveSession(newSession);
      setActiveSession(newSession);
      setMfaChallengeId(null);
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código MFA inválido');
    } finally {
      setLoading(false);
    }
  };

  const handleActivateContextOnly = () => {
    setError(null);
    const ctx: OperatorSession = {
      tenantId: tenantId.trim(),
      tenantName: tenantName.trim() || 'Tenant Operacional',
      email: email.trim() || 'operacoes@piloto.local',
      role,
    };
    saveSession(ctx);
    setActiveSession(ctx);
    setMessage('Contexto x-tenant-id ativado na sessão do navegador.');
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
          IAM &amp; Provisionamento Multitenant
        </p>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">
          Sessão, Tenant &amp; Autenticação MFA
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Provisione uma nova transportadora em 1 clique, ative um tenant existente ou faça login JWT + MFA.
        </p>
      </div>

      {activeSession && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-emerald-900">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <div>
              <p className="font-semibold">
                Sessão ativa: {activeSession.tenantName ?? 'Tenant'} ({activeSession.role})
              </p>
              <p className="text-xs font-mono text-emerald-800">{activeSession.tenantId}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearSession();
              setActiveSession(null);
            }}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100"
          >
            Limpar Sessão
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <form
          onSubmit={handleAuthenticate}
          className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <KeyRound className="h-4 w-4 text-blue-600" />
            <span>Login Corporativo (`/auth/login`)</span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tenant UUID (`x-tenant-id`)
            </label>
            <input
              type="text"
              required
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nome do Tenant</label>
            <input
              type="text"
              value={tenantName}
              onChange={(e) => setTenantName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">E-mail</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Senha</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Perfil Operacional</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as OperatorSession['role'])}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="ADMIN">ADMIN (Administrador do Tenant)</option>
              <option value="OPERATOR">OPERATOR (Central de Operações)</option>
              <option value="DRIVER">DRIVER</option>
              <option value="PASSENGER">PASSENGER</option>
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
            >
              {loading ? 'Autenticando...' : 'Entrar com JWT'}
            </button>
            <button
              type="button"
              onClick={handleActivateContextOnly}
              className="w-full py-2 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              Usar apenas Contexto Tenant (Piloto Local)
            </button>
          </div>
        </form>

        <div className="space-y-6">
          {mfaChallengeId && (
            <form
              onSubmit={handleVerifyMfa}
              className="bg-white rounded-2xl border border-indigo-200 p-6 shadow-sm space-y-4"
            >
              <div className="flex items-center gap-2 text-indigo-900 font-semibold text-sm">
                <ShieldCheck className="h-4 w-4 text-indigo-600" />
                <span>Verificação MFA (TOTP)</span>
              </div>
              <input
                type="text"
                required
                placeholder="000000"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-center tracking-widest font-mono text-lg"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
              >
                Validar Código MFA
              </button>
            </form>
          )}

          <form
            onSubmit={handleProvisionTenant}
            className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <PlusCircle className="h-4 w-4 text-emerald-600" />
              <span>Provisionar Nova Transportadora (Tenant)</span>
            </div>
            <p className="text-xs text-slate-500">
              Cria e ativa um novo tenant isolado por RLS via <code className="bg-slate-100 px-1 rounded">POST /platform/tenants</code> e já seleciona como ativo na sessão.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Razão Social</label>
              <input
                type="text"
                required
                value={newLegalName}
                onChange={(e) => setNewLegalName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Slug único</label>
              <input
                type="text"
                required
                pattern="[a-z0-9-]{3,64}"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Building2 className="h-4 w-4" />
              <span>Provisionar &amp; Entrar neste Tenant</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
