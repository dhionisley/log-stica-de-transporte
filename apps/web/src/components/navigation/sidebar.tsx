'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Briefcase,
  Building2,
  Bus,
  ClipboardList,
  KeyRound,
  Route,
  ShieldAlert,
  Receipt,
  Users,
} from 'lucide-react';

interface NavGroup {
  title: string;
  items: Array<{
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
    badgeTone?: 'emerald' | 'red' | 'amber';
  }>;
}

const navGroups: NavGroup[] = [
  {
    title: 'Operação Diária',
    items: [
      { label: 'Operação do Dia', href: '/', icon: Activity, badge: 'AO VIVO', badgeTone: 'emerald' },
      { label: 'Serviços nos Hotéis', href: '/services', icon: Briefcase },
      { label: 'Pedidos dos Hotéis', href: '/requests', icon: ClipboardList },
      { label: 'Rotas & Embarques', href: '/trips', icon: Route },
    ],
  },
  {
    title: 'Cadastros & Equipe',
    items: [
      { label: 'Hotéis & Unidades', href: '/hotels', icon: Building2 },
      { label: 'Trabalhadores', href: '/workers', icon: Users },
      { label: 'Vans & Motoristas', href: '/fleet', icon: Bus },
    ],
  },
  {
    title: 'Controle & Gestão',
    items: [
      { label: 'Ocorrências & SOS', href: '/safety', icon: ShieldAlert, badge: 'SOS', badgeTone: 'red' },
      { label: 'Faturamento Hotéis', href: '/billing', icon: Receipt },
      { label: 'Relatórios', href: '/reports', icon: BarChart3 },
      { label: 'Acesso / Empresa', href: '/login', icon: KeyRound },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-64 shrink-0 bg-slate-950 text-slate-200 min-h-screen flex flex-col border-r border-slate-800">
      <div className="h-16 flex items-center px-5 border-b border-slate-800 gap-3">
        <div className="h-9 w-9 rounded-xl bg-amber-500 flex items-center justify-center font-bold text-slate-950 text-base shadow-sm">
          ST
        </div>
        <div className="min-w-0">
          <span className="font-semibold text-white tracking-tight block truncate">
            StaffTrans Hotelaria
          </span>
          <span className="block text-[11px] text-slate-400 truncate">
            Equipes &amp; Transporte Hoteleiro
          </span>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Menu principal">
        {navGroups.map((group) => (
          <div key={group.title} className="space-y-1">
            <div className="text-[11px] font-semibold uppercase text-slate-500 px-3 pb-1 tracking-wider">
              {group.title}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

              const badgeClasses =
                item.badgeTone === 'red'
                  ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                  : item.badgeTone === 'emerald'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/30';

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                  {item.badge && (
                    <span
                      className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full ${badgeClasses}`}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-800 text-xs text-slate-400">
        <p className="font-medium text-slate-200">Operação 24h • Multi-Hotel</p>
        <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
          Controle completo de escalas, embarques e privacidade entre hotéis.
        </p>
      </div>
    </aside>
  );
}
