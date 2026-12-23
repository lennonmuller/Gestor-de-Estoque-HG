import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  ClipboardList,
  History,
  LayoutDashboard,
  Menu,
  PackageMinus,
  PackagePlus,
  Settings,
  Target,
  X,
  Lock,
} from 'lucide-react';
import type { NavSectionId } from '../domain/types';

export interface NavItemDef {
  id: NavSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemDef[] = [
  { id: 'dashboard', label: 'Dashboard Geral', icon: LayoutDashboard },
  { id: 'targets', label: 'Metas Diárias', icon: Target },
  { id: 'entries', label: 'Entradas / Novos Lotes', icon: PackagePlus },
  { id: 'outputs', label: 'Saídas / Movimentações', icon: PackageMinus },
  { id: 'loans', label: 'Empréstimos', icon: ArrowLeftRight },
  { id: 'reports', label: 'Relatórios', icon: BarChart3 },
  { id: 'history', label: 'Histórico de Operações', icon: History },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

export function Layout({
  activeNav,
  onNavigate,
  hasDemoData,
  authEnabled,
  onLockNow,
  onQuickSales,
  children,
}: {
  activeNav: NavSectionId;
  onNavigate: (id: NavSectionId) => void;
  hasDemoData: boolean;
  authEnabled: boolean;
  onLockNow?: () => void;
  onQuickSales: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentItem = NAV_ITEMS.find((n) => n.id === activeNav) || NAV_ITEMS[0];

  const navContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex items-center justify-between px-4 pb-5 pt-2">
          <div>
            <div className="font-display text-lg font-bold tracking-tight text-[#1E4D3B]">
              Gestor de Sumos
            </div>
            <div className="text-xs text-[#5B665F]">Bairro Azul · Lisboa</div>
          </div>
          <button
            type="button"
            className="rounded-lg p-1.5 text-[#5B665F] hover:bg-[#EFECE4] lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Navegação principal" className="space-y-1 px-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeNav;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  setMobileOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1E4D3B] text-white'
                    : 'text-[#1A241E] hover:bg-[#EFECE4]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#5B665F]'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2 border-t border-[#E2DFD5] px-3 pt-4">
        {hasDemoData ? (
          <div className="rounded-lg bg-[#FFF7ED] px-3 py-2 text-xs text-[#9A3412] border border-[#FDBA74]">
            <div className="font-semibold">Dados de demonstração ativos</div>
            <button
              type="button"
              onClick={() => {
                onNavigate('settings');
                setMobileOpen(false);
              }}
              className="mt-1 underline hover:no-underline"
            >
              Gerir ou limpar em Configurações
            </button>
          </div>
        ) : null}

        {authEnabled && onLockNow ? (
          <button
            type="button"
            onClick={onLockNow}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E2DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1A241E] hover:bg-[#EFECE4]"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Bloquear Terminal</span>
          </button>
        ) : null}

        <p className="px-1 text-[11px] leading-relaxed text-[#5B665F]">
          Iniciativa operacional independente. Não é um produto oficial da Honest Greens.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#1A241E] lg:grid lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Desktop Sidebar */}
      <aside className="hidden border-r border-[#E2DFD5] bg-white py-4 lg:sticky lg:top-0 lg:block lg:h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-72 border-r border-[#E2DFD5] bg-white py-4">
            {navContent}
          </aside>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#E2DFD5] bg-white/95 px-4 py-3 backdrop-blur-sm lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2DFD5] text-[#1A241E] hover:bg-[#EFECE4] lg:hidden"
              aria-label="Abrir navegação"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-[#5B665F] sm:inline">Bairro Azul</span>
              <span className="hidden text-[#5B665F] sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-display text-base font-bold text-[#1A241E] sm:text-lg">
                {currentItem.label}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={onQuickSales}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#163B2D] whitespace-nowrap"
          >
            <ClipboardList className="h-4 w-4" />
            <span>Registar Vendas</span>
          </button>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1280px] flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
