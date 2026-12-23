import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import { api, setMemoryToken } from './api/client';
import { Layout } from './components/Layout';
import { computeAlerts } from './domain/alerts';
import { todayIsoDate } from './domain/fefo';
import { computeDashboardMetrics, computeWasteMetrics } from './domain/reports';
import { computeDailyTargets } from './domain/targets';
import type { AppSnapshot, NavSectionId } from './domain/types';
import { DashboardView } from './views/DashboardView';
import { EntriesView } from './views/EntriesView';
import { HistoryView } from './views/HistoryView';
import { LoansView } from './views/LoansView';
import { OutputsView } from './views/OutputsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { TargetsView } from './views/TargetsView';

export function App() {
  const [activeNav, setActiveNav] = useState<NavSectionId>('dashboard');
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<{
    authRequired: boolean;
    authenticated: boolean;
    envManaged: boolean;
  }>({ authRequired: false, authenticated: true, envManaged: false });
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadApp = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      if (!status.authenticated) {
        setSnapshot(null);
        setLoading(false);
        return;
      }
      const data = await api.getBootstrap();
      setSnapshot(data);
    } catch (err) {
      const e = err as Error & { authRequired?: boolean };
      if (e.authRequired) {
        setAuthStatus((prev) => ({ ...prev, authRequired: true, authenticated: false }));
      } else {
        setLoadError(e.message || 'Erro ao carregar dados do servidor.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadApp();
  }, [loadApp]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      await api.login(passcodeInput);
      setPasscodeInput('');
      await loadApp();
    } catch (err) {
      setAuthError((err as Error).message || 'Código inválido.');
    }
  };

  const handleLockNow = async () => {
    await api.logout();
    setMemoryToken(null);
    setSnapshot(null);
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
  };

  const refDate = todayIsoDate();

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
          A carregar inventário de sumos...
        </div>
      </div>
    );
  }

  if (authStatus.authRequired && !authStatus.authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5F0] p-4">
        <div className="w-full max-w-sm rounded-xl border border-[#E2DFD5] bg-white p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-[#1E4D3B]">
            <Lock className="h-5 w-5" />
            <h1 className="font-display text-lg font-bold">Gestor de Estoque de Sumos</h1>
          </div>
          <p className="text-xs text-[#5B665F]">
            Acesso privado · Bairro Azul, Lisboa. Introduza o código operacional da loja.
          </p>
          <form onSubmit={handleLogin} className="space-y-3">
            {authError ? (
              <div
                role="alert"
                className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
              >
                {authError}
              </div>
            ) : null}
            <div>
              <label htmlFor="auth-pass" className="block text-xs font-semibold text-[#5B665F]">
                Código de Acesso
              </label>
              <input
                id="auth-pass"
                type="password"
                autoFocus
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-[#1E4D3B] py-2.5 text-sm font-semibold text-white hover:bg-[#163B2D]"
            >
              Entrar
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (loadError || !snapshot || !dashboardMetrics || !wasteMetrics) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F5F0] p-6">
        <div className="max-w-md rounded-xl border border-[#FECACA] bg-white p-6 space-y-3">
          <h1 className="font-display text-base font-bold text-[#991B1B]">
            Erro ao iniciar a aplicação
          </h1>
          <p className="text-xs text-[#5B665F]">{loadError || 'Sem resposta do servidor.'}</p>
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

  const hasDemoData =
    snapshot.lots.some((l) => l.isDemo) || snapshot.operations.some((o) => o.isDemo);

  return (
    <Layout
      activeNav={activeNav}
      onNavigate={setActiveNav}
      hasDemoData={hasDemoData}
      authEnabled={snapshot.settings.authEnabled}
      onLockNow={handleLockNow}
      onQuickSales={() => setActiveNav('outputs')}
    >
      {activeNav === 'dashboard' ? (
        <DashboardView
          metrics={dashboardMetrics}
          alerts={alerts}
          waste={wasteMetrics}
          onNavigate={setActiveNav}
        />
      ) : null}

      {activeNav === 'targets' ? (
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

      {activeNav === 'entries' ? (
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

      {activeNav === 'outputs' ? (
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

      {activeNav === 'loans' ? (
        <LoansView
          loans={snapshot.loans}
          stores={snapshot.stores}
          categories={snapshot.categories}
          flavors={snapshot.flavors}
          lots={snapshot.lots}
          refDate={refDate}
          onRegisterReturn={async (payload) => {
            const res = await api.registerLoanReturn(payload);
            setSnapshot(res.snapshot);
          }}
        />
      ) : null}

      {activeNav === 'reports' ? (
        <ReportsView
          categories={snapshot.categories}
          flavors={snapshot.flavors}
          stores={snapshot.stores}
          lots={snapshot.lots}
          loans={snapshot.loans}
          salesLogs={snapshot.salesLogs}
          operations={snapshot.operations}
          targets={targets}
          settings={snapshot.settings}
          refDate={refDate}
        />
      ) : null}

      {activeNav === 'history' ? (
        <HistoryView
          operations={snapshot.operations}
          categories={snapshot.categories}
          flavors={snapshot.flavors}
          onCorrectOperation={async (payload) => {
            const res = await api.correctOperation(payload);
            setSnapshot(res.snapshot);
          }}
        />
      ) : null}

      {activeNav === 'settings' ? (
        <SettingsView
          settings={snapshot.settings}
          categories={snapshot.categories}
          flavors={snapshot.flavors}
          stores={snapshot.stores}
          hasDemoData={hasDemoData}
          envManagedAuth={authStatus.envManaged}
          onSaveSettings={async (payload) => {
            const res = await api.updateSettings(payload);
            setSnapshot(res.snapshot);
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
          onAddStore={async (payload) => {
            const res = await api.addStore(payload);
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
            const blob = new Blob([JSON.stringify(backup, null, 2)], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `sumos-bairro-azul-backup-${refDate}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
          onRestoreBackup={async (data) => {
            const res = await api.restoreBackup(data);
            setSnapshot(res.snapshot);
          }}
          onEnableAuth={async (passcode) => {
            const res = await api.claimPasscode(passcode);
            setAuthStatus((prev) => ({
              ...prev,
              authRequired: res.authRequired,
              authenticated: res.authenticated,
            }));
            await loadApp();
          }}
          onDisableAuth={async () => {
            await api.disableAuth();
            setMemoryToken(null);
            setAuthStatus((prev) => ({
              ...prev,
              authRequired: false,
              authenticated: true,
            }));
            await loadApp();
          }}
        />
      ) : null}
    </Layout>
  );
}

export default App;
