'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, CheckCircle2, LogOut, ShieldAlert, WifiOff } from 'lucide-react';
import { apiRequest } from '../../lib/api-client';
import {
  clearSession,
  getSession,
  subscribeSessionChanges,
  type OperatorSession,
} from '../../lib/session';

export function Header() {
  const [session, setSession] = useState<OperatorSession | null>(null);
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    setSession(getSession());
    const unsub = subscribeSessionChanges(setSession);

    let cancelled = false;
    const probe = async () => {
      try {
        await apiRequest<{ status: string }>('/health/live', { skipTenantHeader: true });
        if (!cancelled) setApiOnline(true);
      } catch {
        if (!cancelled) setApiOnline(false);
      }
    };

    void probe();
    const timer = window.setInterval(() => void probe(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsub();
    };
  }, []);

  const initials = (session?.email ?? 'OP').slice(0, 2).toUpperCase();

  return (
    <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shadow-sm">
      <div className="flex items-center gap-3 min-w-0">
        <Link
          href="/login"
          className="flex items-center gap-2 text-sm text-slate-700 bg-slate-100 hover:bg-slate-200/80 transition-colors px-3 py-1.5 rounded-lg border border-slate-200 min-w-0"
        >
          <Building2 className="h-4 w-4 text-amber-600 shrink-0" />
          <span className="font-semibold text-slate-900 truncate">
            {session?.tenantName ?? 'Selecionar Operadora'}
          </span>
        </Link>
      </div>

      <div className="flex items-center gap-3">
        {apiOnline === true ? (
          <div className="flex items-center gap-1.5 text-xs bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-full border border-emerald-200 font-medium">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>Sistema Online</span>
          </div>
        ) : apiOnline === false ? (
          <div className="flex items-center gap-1.5 text-xs bg-amber-50 text-amber-800 px-3 py-1.5 rounded-full border border-amber-200 font-medium">
            <WifiOff className="h-3.5 w-3.5 text-amber-600" />
            <span>Reconectando...</span>
          </div>
        ) : null}

        <Link
          href="/safety"
          className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors shadow-sm"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>Emergência SOS</span>
        </Link>

        {session ? (
          <div className="flex items-center gap-2">
            <div
              title={session.email ?? 'Operador'}
              className="h-8 w-8 rounded-full bg-slate-900 text-white font-semibold flex items-center justify-center text-xs"
            >
              {initials}
            </div>
            <button
              type="button"
              onClick={clearSession}
              title="Sair"
              className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="text-xs font-semibold px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white transition-colors"
          >
            Entrar
          </Link>
        )}
      </div>
    </header>
  );
}
