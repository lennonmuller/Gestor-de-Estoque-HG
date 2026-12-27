import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  Eye,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageMinus,
  PackagePlus,
  Settings,
  Target,
  Users,
  X,
} from 'lucide-react';
import type {
  ActiveSessionContext,
  NavSectionId,
  StoreNotification,
  StoreRole,
} from '../domain/types';

export interface NavItemDef {
  id: NavSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  allowedRoles?: StoreRole[];
  platformOnly?: boolean;
}

export const NAV_ITEMS: NavItemDef[] = [
  { id: 'dashboard', label: 'Dashboard Geral', icon: LayoutDashboard },
  { id: 'targets', label: 'Metas Diárias', icon: Target },
  {
    id: 'entries',
    label: 'Entradas / Novos Lotes',
    icon: PackagePlus,
    allowedRoles: ['admin', 'manager', 'operator'],
  },
  {
    id: 'outputs',
    label: 'Saídas / Movimentações',
    icon: PackageMinus,
    allowedRoles: ['admin', 'manager', 'operator'],
  },
  {
    id: 'loans',
    label: 'Transferências',
    icon: ArrowLeftRight,
    allowedRoles: ['admin', 'manager', 'readonly'],
  },
  {
    id: 'reports',
    label: 'Relatórios',
    icon: BarChart3,
    allowedRoles: ['admin', 'manager', 'readonly'],
  },
  {
    id: 'history',
    label: 'Histórico de Operações',
    icon: History,
    allowedRoles: ['admin', 'manager', 'operator', 'readonly'],
  },
  {
    id: 'users',
    label: 'Gestão de Utilizadores',
    icon: Users,
    allowedRoles: ['admin'],
  },
  {
    id: 'settings',
    label: 'Configurações',
    icon: Settings,
    allowedRoles: ['admin'],
  },
  {
    id: 'platform',
    label: 'Consola da Plataforma',
    icon: Building2,
    platformOnly: true,
  },
];

const ROLE_LABELS: Record<StoreRole, string> = {
  admin: 'Admin Loja',
  manager: 'Gerente',
  operator: 'Operador',
  readonly: 'Leitura',
};

export function Layout({
  activeNav,
  session,
  notifications = [],
  onNavigate,
  onSwitchTenant,
  onExitSupport,
  onMarkNotificationsRead,
  onLogout,
  onQuickSales,
  hasDemoData,
  children,
}: {
  activeNav: NavSectionId;
  session: ActiveSessionContext;
  notifications?: StoreNotification[];
  onNavigate: (id: NavSectionId) => void;
  onSwitchTenant: (tenantId: string) => void;
  onExitSupport: () => void;
  onMarkNotificationsRead: () => void;
  onLogout: () => void;
  onQuickSales: () => void;
  hasDemoData: boolean;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.platformOnly) return session.user.isPlatformAdmin;
    if (!session.activeTenantId || !session.activeRole) return false;
    if (item.allowedRoles && !item.allowedRoles.includes(session.activeRole)) return false;
    return true;
  });

  const currentItem = visibleNavItems.find((n) => n.id === activeNav) ||
    NAV_ITEMS.find((n) => n.id === activeNav) ||
    NAV_ITEMS[0];

  const storeName = session.activeTenant?.name || 'Plataforma Multi-Unidade';
  const storeLocation = session.activeTenant?.location || 'Gestão Central';
  const unreadCount = notifications.filter((n) => !n.readAt).length;
  const canRecordSales =
    session.activeRole === 'admin' ||
    session.activeRole === 'manager' ||
    session.activeRole === 'operator';

  const navContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex items-center justify-between px-4 pb-4 pt-2">
          <button
            type="button"
            onClick={() => {
              onNavigate(session.activeTenantId ? 'dashboard' : 'platform');
              setMobileOpen(false);
            }}
            className="min-w-0 text-left transition-opacity hover:opacity-80"
          >
            <div className="truncate font-display text-base font-bold tracking-tight text-[#1E4D3B]">
              Gestor de Sumos
            </div>
            <div className="truncate text-xs text-[#5B665F]">
              {storeName} · {storeLocation}
            </div>
          </button>
          <button
            type="button"
            className="pressable rounded-lg p-1.5 text-[#5B665F] hover:bg-[#EFECE4] lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Controlled Store Switcher (only shown if user has explicit authorization to >1 store) */}
        {session.memberships.length > 1 && !session.isSupportSession ? (
          <div className="mb-3 px-3">
            <label htmlFor="store-switcher" className="block text-[10px] font-semibold uppercase tracking-wide text-[#5B665F]">
              Unidade ativa
            </label>
            <select
              id="store-switcher"
              value={session.activeTenantId || ''}
              onChange={(e) => {
                onSwitchTenant(e.target.value);
                setMobileOpen(false);
              }}
              className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-2.5 text-xs font-semibold text-[#1A241E]"
            >
              {session.memberships.map((m) => (
                <option key={m.tenantId} value={m.tenantId}>
                  {m.tenantName} ({ROLE_LABELS[m.role]})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <nav aria-label="Navegação principal" className="space-y-1 px-2">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeNav;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  setMobileOpen(false);
                  window.scrollTo({ top: 0, behavior: 'auto' });
                }}
                className={`pressable flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium whitespace-nowrap ${
                  active ? 'bg-[#1E4D3B] text-white' : 'text-[#1A241E] hover:bg-[#EFECE4]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#5B665F]'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2.5 border-t border-[#E2DFD5] px-3 pt-4">
        {hasDemoData && session.activeTenantId ? (
          <div className="rounded-lg border border-[#FDBA74] bg-[#FFF7ED] px-3 py-2 text-xs text-[#9A3412]">
            <div className="font-semibold">Dados de demonstração ativos</div>
            {session.activeRole === 'admin' ? (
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
            ) : null}
          </div>
        ) : null}

        <div className="rounded-lg bg-[#FAF9F6] px-3 py-2 text-xs">
          <div className="truncate font-semibold text-[#1A241E]">{session.user.displayName}</div>
          <div className="truncate font-mono text-[10px] text-[#5B665F]">{session.user.email}</div>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-[#1E4D3B]">
            {session.isSupportSession
              ? 'Suporte (Leitura Auditada)'
              : session.activeRole
                ? ROLE_LABELS[session.activeRole]
                : session.user.isPlatformAdmin
                  ? 'Admin Plataforma'
                  : 'Sem papel'}
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="pressable flex w-full items-center justify-center gap-2 rounded-lg border border-[#E2DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1A241E] hover:bg-[#EFECE4]"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Terminar Sessão</span>
        </button>

        <p className="px-1 text-[10px] leading-relaxed text-[#5B665F]">
          Iniciativa operacional independente. Não é um produto oficial da Honest Greens.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#1A241E] lg:grid lg:grid-cols-[268px_minmax(0,1fr)]">
      <aside className="hidden border-r border-[#E2DFD5] bg-white py-4 lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto">
        {navContent}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="animate-scrim fixed inset-0 bg-[#1A241E]/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="animate-drawer relative z-10 h-full w-72 border-r border-[#E2DFD5] bg-white py-4 shadow-xl">
            {navContent}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        {session.isSupportSession ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#9A3412] px-4 py-2 text-xs text-white lg:px-8">
            <div className="flex items-center gap-2">
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span>
                Modo Inspeção de Suporte (somente leitura) · {storeName} · Motivo:{' '}
                <strong>{session.supportReason}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={onExitSupport}
              className="rounded border border-white/50 bg-white/10 px-2.5 py-1 font-semibold hover:bg-white/20"
            >
              Sair da inspeção
            </button>
          </div>
        ) : null}

        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#E2DFD5] bg-white/95 px-4 py-3 backdrop-blur-sm lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="pressable inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2DFD5] text-[#1A241E] hover:bg-[#EFECE4] lg:hidden"
              aria-label="Abrir navegação"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden max-w-[200px] truncate text-[#5B665F] sm:inline">
                {storeName}
              </span>
              <span className="hidden text-[#5B665F] sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-display text-base font-bold text-[#1A241E] sm:text-lg">
                {currentItem.label}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {session.activeTenantId ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="pressable relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2DFD5] bg-white text-[#1A241E] hover:bg-[#EFECE4]"
                  aria-label="Notificações da unidade"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 ? (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C53030] px-1 text-[10px] font-bold text-white">
                      {unreadCount}
                    </span>
                  ) : null}
                </button>

                {notifOpen ? (
                  <div className="fixed right-4 top-16 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-[#E2DFD5] bg-white p-3 shadow-xl sm:absolute sm:right-0 sm:top-11">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1A241E]">
                        Notificações ({unreadCount} por ler)
                      </span>
                      {unreadCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            onMarkNotificationsRead();
                            setNotifOpen(false);
                          }}
                          className="text-[11px] font-semibold text-[#1E4D3B] hover:underline"
                        >
                          Marcar lidas
                        </button>
                      ) : null}
                    </div>
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[#5B665F]">
                          Sem notificações recentes.
                        </p>
                      ) : (
                        notifications.slice(0, 12).map((n) => (
                          <div
                            key={n.id}
                            className={`rounded-lg border p-2.5 text-xs ${
                              n.readAt
                                ? 'border-[#EFECE4] bg-white text-[#5B665F]'
                                : 'border-[#C7DCD1] bg-[#F2F6F4] text-[#1A241E]'
                            }`}
                          >
                            <div className="font-semibold">{n.title}</div>
                            <p className="mt-0.5 text-[11px] leading-relaxed">{n.message}</p>
                            <div className="mt-1 text-[10px] text-[#5B665F]">
                              {new Date(n.createdAt).toLocaleString('pt-PT')}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {canRecordSales ? (
              <button
                type="button"
                onClick={onQuickSales}
                className="pressable inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
              >
                <ClipboardList className="h-4 w-4" />
                <span className="hidden sm:inline">Registar Vendas</span>
              </button>
            ) : null}
          </div>
        </header>

        <main
          key={activeNav}
          className="animate-view-enter mx-auto w-full min-w-0 max-w-[1280px] flex-1 p-4 lg:p-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
