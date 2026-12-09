'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Navigation2,
  CalendarDays,
  Bus,
  ShieldAlert,
  Receipt,
  BarChart3,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeTone?: 'blue' | 'red' | 'emerald';
}

const navItems: NavItem[] = [
  { label: 'Central de Operações', href: '/', icon: Navigation2, badge: 'AO VIVO', badgeTone: 'emerald' },
  { label: 'Viagens & Otimização', href: '/trips', icon: CalendarDays },
  { label: 'Frota & Cadastros', href: '/fleet', icon: Bus },
  { label: 'Segurança & SOS', href: '/safety', icon: ShieldAlert, badge: 'SOS', badgeTone: 'red' },
  { label: 'Faturamento & Fiscal', href: '/billing', icon: Receipt },
  { label: 'Relatórios & SLI', href: '/reports', icon: BarChart3 },
  { label: 'Sessão & Tenant', href: '/login', icon: KeyRound },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-64 shrink-0 bg-slate-950 text-slate-200 min-h-screen flex flex-col border-r border-slate-800">
      <div className="h-16 flex items-center px-5 border-b border-slate-800 gap-3">
        <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-white text-lg shadow-sm">
          T
        </div>
        <div className="min-w-0">
          <span className="font-semibold text-white tracking-tight block truncate">
            Transport Platform
          </span>
          <span className="block text-[11px] text-slate-400">SaaS Multitenant CCO</span>
        </div>
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Navegação principal">
        <div className="text-[11px] font-semibold uppercase text-slate-500 px-3 pb-2 tracking-wider">
          Operação & Gestão
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

          const badgeClasses =
            item.badgeTone === 'red'
              ? 'bg-red-500/20 text-red-300 border border-red-500/30'
              : item.badgeTone === 'emerald'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-slate-800 text-slate-300';

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </div>
              {item.badge && (
                <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full ${badgeClasses}`}>
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
        <div className="flex items-center gap-2 text-slate-200">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="font-medium">PostgreSQL FORCE RLS</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Isolamento por tenant, Outbox transacional e auditoria imutável ativos.
        </p>
      </div>
    </aside>
  );
}
