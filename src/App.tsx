import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api/client';
import { Layout } from './components/Layout';
import { computeAlerts } from './domain/alerts';
import { todayIsoDate, todayIsoInTimezone } from './domain/fefo';
import { computeDashboardMetrics, computeWasteMetrics } from './domain/reports';
import { computeDailyTargets } from './domain/targets';
import type { ActiveSessionContext, AppSnapshot, LossReason, NavSectionId } from './domain/types';
import { AuthView } from './views/AuthView';
import { DashboardView } from './views/DashboardView';
import { EntriesView } from './views/EntriesView';
import { HistoryView } from './views/HistoryView';
import { LandingView } from './views/LandingView';
import { LoansView } from './views/LoansView';
import { OutputsView } from './views/OutputsView';
import { PlatformView } from './views/PlatformView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { TargetsView } from './views/TargetsView';
import { UsersView } from './views/UsersView';

function readUrlAuthTokens(): { inviteToken: string | null; resetToken: string | null } {
  const params = new URLSearchParams(window.location.search);
  return {
    inviteToken: params.get('invite'),
    resetToken: params.get('reset'),
  };
}

export function App() {
  const [{ inviteToken, resetToken }, setUrlTokens] = useState(() => readUrlAuthTokens());
  const [showAuthScreen, setShowAuthScreen] = useState(() =>
    Boolean(readUrlAuthTokens().inviteToken || readUrlAuthTokens().resetToken)
  );
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [existingStores, setExistingStores] = useState<
    Array<{ id: string; name: string; location: string; isPrimary: boolean }>
  >([]);
  const [session, setSession] = useState<ActiveSessionContext | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [activeNav, setActiveNav] = useState<NavSectionId>('dashboard');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const clearUrlTokens = useCallback(() => {
    window.history.replaceState({}, '', window.location.pathname);
    setUrlTokens({ inviteToken: null, resetToken: null });
  }, []);

  const fetchTenantSnapshot = useCallback(async (sess: ActiveSessionContext) => {
    if (!sess.activeTenantId) {
      setSnapshot(null);
      setActiveNav('platform');
      return;
    }
    const data = await api.getBootstrap();
    setSnapshot(data);
    setActiveNav((prev) => (prev === 'platform' && !sess.user.isPlatformAdmin ? 'dashboard' : prev));
  }, []);

  const loadApp = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const status = await api.getAuthStatus();
      setNeedsBootstrap(status.needsBootstrap);
      setExistingStores(status.existingStores || []);
      if (!status.authenticated || !status.session) {
        setSession(null);
        setSnapshot(null);
        return;
      }
      setSession(status.session);
      setShowAuthScreen(false);
      await fetchTenantSnapshot(status.session);
    } catch (err) {
      const e = err as Error & { authRequired?: boolean };
      if (e.authRequired) {
        setSession(null);
        setSnapshot(null);
        setShowAuthScreen(true);
      } else {
        setLoadError(e.message || 'Erro ao carregar dados do servidor.');
      }
    } finally {
      setLoading(false);
    }
  }, [fetchTenantSnapshot]);

  useEffect(() => {
    void loadApp();
  }, [loadApp]);

  const handleAuthenticated = async (nextSession: ActiveSessionContext) => {
    setSession(nextSession);
    setNeedsBootstrap(false);
    setShowAuthScreen(false);
    setActiveNav(nextSession.activeTenantId ? 'dashboard' : 'platform');
    setLoading(true);
    setLoadError(null);
    try {
      await fetchTenantSnapshot(nextSession);
    } catch (err) {
      setLoadError((err as Error).message || 'Erro ao carregar unidade.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setSession(null);
    setSnapshot(null);
    setShowAuthScreen(true);
    setActiveNav('dashboard');
  };

  const handleSwitchTenant = async (tenantId: string) => {
    setLoading(true);
    try {
      const res = await api.switchTenant(tenantId);
      if (res.session) {
        setSession(res.session);
        setActiveNav('dashboard');
        await fetchTenantSnapshot(res.session);
      }
    } catch (err) {
      setLoadError((err as Error).message || 'Erro ao trocar de unidade.');
    } finally {
      setLoading(false);
    }
  };

  const handleExitSupport = async () => {
    setLoading(true);
    try {
      const res = await api.exitSupportSession();
      if (res.session) {
        setSession(res.session);
        if (res.session.activeTenantId) {
          setActiveNav('platform');
          await fetchTenantSnapshot(res.session);
        } else {
          setSnapshot(null);
          setActiveNav('platform');
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const refDate = snapshot?.settings.timezone
    ? todayIsoInTimezone(snapshot.settings.timezone)
    : todayIsoDate();

  const targets = useMemo(() => {
    if (!snapshot) return [];
    return computeDailyTargets({
      categories: snapshot.categories,
      flavors: snapshot.flavors,
      lots: snapshot.lots,
      salesLogs: snapshot.salesLogs,
      settings: snapshot.settings,
      refDate,
    });
  }, [snapshot, refDate]);

  const dashboardMetrics = useMemo(() => {
    if (!snapshot) return null;
    return computeDashboardMetrics({
      categories: snapshot.categories,
      flavors: snapshot.flavors,
      lots: snapshot.lots,
      loans: snapshot.loans,
      salesLogs: snapshot.salesLogs,
      operations: snapshot.operations,
      targets,
      settings: snapshot.settings,
      refDate,
    });
  }, [snapshot, targets, refDate]);

  const wasteMetrics = useMemo(() => {
    if (!snapshot) return null;
    return computeWasteMetrics({
      categories: snapshot.categories,
      flavors: snapshot.flavors,
      lots: snapshot.lots,
      loans: snapshot.loans,
      losses: snapshot.losses,
      targets,
      settings: snapshot.settings,
      refDate,
    });
  }, [snapshot, targets, refDate]);

  const alerts = useMemo(() => {
    if (!snapshot) return [];
    return computeAlerts({
      categories: snapshot.categories,
      flavors: snapshot.flavors,
      lots: snapshot.lots,
      loans: snapshot.loans,
      targets,
      settings: snapshot.settings,
      refDate,
    });
  }, [snapshot, targets, refDate]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5F0] p-6">
        <div className="rounded-xl border border-[#E2DFD5] bg-white px-6 py-5 text-sm text-[#5B665F]">
          A carregar plataforma segura...
        </div>
      </div>
    );
  }

  // Unauthenticated routes: public institutional landing OR Login / Bootstrap / Invite / Reset
  if (!session) {
    if (showAuthScreen || inviteToken || resetToken) {
      return (
        <AuthView
          needsBootstrap={needsBootstrap}
          existingStores={existingStores}
          inviteToken={inviteToken}
          resetToken={resetToken}
          onAuthenticated={(s) => void handleAuthenticated(s)}
          onBackToLanding={
            !inviteToken && !resetToken ? () => setShowAuthScreen(false) : undefined
          }
          onClearUrlTokens={clearUrlTokens}
        />
      );
    }
    return (
      <LandingView
        needsBootstrap={needsBootstrap}
        onGoToLogin={() => setShowAuthScreen(true)}
      />
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5F0] p-6">
        <div className="max-w-md space-y-3 rounded-xl border border-[#FECACA] bg-white p-6">
          <h1 className="font-display text-base font-bold text-[#991B1B]">
            Erro ao carregar a unidade
          </h1>
          <p className="text-xs text-[#5B665F]">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadApp()}
            className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  const hasDemoData = snapshot
    ? snapshot.lots.some((l) => l.isDemo) || snapshot.operations.some((o) => o.isDemo)
    : false;
  const canMutateLoans = session.activeRole === 'admin' || session.activeRole === 'manager';
  const canCorrectOps =
    session.activeRole === 'admin' ||
    (session.activeRole === 'manager' && session.permissions.managerCanCorrectOperations);

  const effectiveNav: NavSectionId =
    !session.activeTenantId && session.user.isPlatformAdmin ? 'platform' : activeNav;

  return (
    <Layout
      activeNav={effectiveNav}
      session={session}
      notifications={snapshot?.notifications || []}
      onNavigate={setActiveNav}
      onSwitchTenant={(tId) => void handleSwitchTenant(tId)}
      onExitSupport={() => void handleExitSupport()}
      onMarkNotificationsRead={() => {
        void api.markNotificationsRead().then((r) => setSnapshot(r.snapshot));
      }}
      onLogout={() => void handleLogout()}
      onQuickSales={() => setActiveNav('outputs')}
      hasDemoData={hasDemoData}
    >
      {effectiveNav === 'platform' && session.user.isPlatformAdmin ? (
        <PlatformView
          onEnterSupport={(supportSession) => {
            void handleAuthenticated(supportSession);
          }}
        />
      ) : null}

      {snapshot && dashboardMetrics && wasteMetrics ? (
        <>
          {effectiveNav === 'dashboard' ? (
            <DashboardView
              storeName={snapshot.activeTenant.name}
              metrics={dashboardMetrics}
              alerts={alerts}
              waste={wasteMetrics}
              onNavigate={setActiveNav}
            />
          ) : null}

          {effectiveNav === 'targets' ? (
            <TargetsView
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              salesLogs={snapshot.salesLogs}
              targets={targets}
              settings={snapshot.settings}
              refDate={refDate}
              onNavigate={setActiveNav}
            />
          ) : null}

          {effectiveNav === 'entries' ? (
            <EntriesView
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              stores={snapshot.stores}
              lots={snapshot.lots}
              refDate={refDate}
              onAddPurchase={async (payload) => {
                const res = await api.addPurchase(payload);
                setSnapshot(res.snapshot);
              }}
              onAddLoanIn={async (payload) => {
                const res = await api.addLoanIn(payload);
                setSnapshot(res.snapshot);
              }}
            />
          ) : null}

          {effectiveNav === 'outputs' ? (
            <OutputsView
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              stores={snapshot.stores}
              lots={snapshot.lots}
              salesLogs={snapshot.salesLogs}
              settings={snapshot.settings}
              refDate={refDate}
              onSubmitDailySales={async (payload) => {
                const res = await api.submitDailySales(payload);
                setSnapshot(res.snapshot);
              }}
              onCreateLoanOut={async (payload) => {
                const res = await api.createLoanOut(payload);
                setSnapshot(res.snapshot);
              }}
            />
          ) : null}

          {effectiveNav === 'loans' ? (
            <LoansView
              storeName={snapshot.activeTenant.name}
              activeTenantId={snapshot.activeTenant.id}
              transfers={snapshot.transfers}
              loans={snapshot.loans}
              stores={snapshot.stores}
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              lots={snapshot.lots}
              refDate={refDate}
              canMutate={canMutateLoans}
              onCreateTransfer={async (payload) => {
                const res = await api.createTransfer(payload);
                setSnapshot(res.snapshot);
              }}
              onSendTransfer={async (transferId) => {
                const res = await api.sendTransfer(transferId);
                setSnapshot(res.snapshot);
              }}
              onReceiveTransfer={async (transferId, payload) => {
                const res = await api.receiveTransfer(transferId, payload);
                setSnapshot(res.snapshot);
              }}
              onCloseTransfer={async (transferId, payload) => {
                const res = await api.closeTransfer(transferId, payload);
                setSnapshot(res.snapshot);
              }}
              onRegisterReturn={async (payload) => {
                const res = await api.registerLoanReturn(payload);
                setSnapshot(res.snapshot);
              }}
            />
          ) : null}

          {effectiveNav === 'reports' ? (
            <ReportsView
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              stores={snapshot.stores}
              lots={snapshot.lots}
              loans={snapshot.loans}
              salesLogs={snapshot.salesLogs}
              operations={snapshot.operations}
              losses={snapshot.losses}
              lastExpiryCheck={snapshot.lastExpiryCheck}
              targets={targets}
              settings={snapshot.settings}
              refDate={refDate}
              canManageLosses={canMutateLoans}
              onRecordManualLoss={async (payload: {
                lotId: string;
                qty: number;
                reason: LossReason;
                notes: string;
              }) => {
                const res = await api.recordManualLoss(payload);
                setSnapshot(res.snapshot);
              }}
              onReverseLoss={async (lossId: string, reason: string) => {
                const res = await api.reverseLoss(lossId, reason);
                setSnapshot(res.snapshot);
              }}
              onRunExpiryCheck={async () => {
                const res = await api.runExpiryCheck();
                setSnapshot(res.snapshot);
                return res.summary;
              }}
            />
          ) : null}

          {effectiveNav === 'history' ? (
            <HistoryView
              operations={snapshot.operations}
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              canCorrect={canCorrectOps}
              onCorrectOperation={async (payload) => {
                const res = await api.correctOperation(payload);
                setSnapshot(res.snapshot);
              }}
            />
          ) : null}

          {effectiveNav === 'users' && session.activeRole === 'admin' ? (
            <UsersView
              storeName={snapshot.activeTenant.name}
              currentUserId={session.user.id}
            />
          ) : null}

          {effectiveNav === 'settings' && session.activeRole === 'admin' ? (
            <SettingsView
              settings={snapshot.settings}
              categories={snapshot.categories}
              flavors={snapshot.flavors}
              stores={snapshot.stores}
              hasDemoData={hasDemoData}
              onSaveSettings={async (payload) => {
                const res = await api.updateSettings(payload);
                setSnapshot(res.snapshot);
                // Refresh session context so header/sidebar immediately show updated store name/location
                const st = await api.getAuthStatus();
                if (st.session) setSession(st.session);
              }}
              onAddCategory={async (name) => {
                const res = await api.addCategory(name);
                setSnapshot(res.snapshot);
              }}
              onAddFlavor={async (payload) => {
                const res = await api.addFlavor(payload);
                setSnapshot(res.snapshot);
              }}
              onUpdateFlavor={async (id, payload) => {
                const res = await api.updateFlavor(id, payload);
                setSnapshot(res.snapshot);
              }}
              onResetDemo={async () => {
                const res = await api.resetDemo();
                setSnapshot(res.snapshot);
              }}
              onClearDemo={async () => {
                const res = await api.clearDemo();
                setSnapshot(res.snapshot);
              }}
              onDownloadBackup={async () => {
                const backup = await api.getBackup();
                const slug = (snapshot.activeTenant.internalCode || snapshot.activeTenant.slug)
                  .toLowerCase()
                  .replace(/[^a-z0-9-]+/g, '-');
                const blob = new Blob([JSON.stringify(backup, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `sumos-${slug}-backup-${refDate}.json`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              onRestoreBackup={async (data) => {
                const res = await api.restoreBackup(data);
                setSnapshot(res.snapshot);
              }}
              onChangePassword={async (payload) => {
                await api.changePassword(payload);
              }}
            />
          ) : null}
        </>
      ) : null}
    </Layout>
  );
}

export default App;
