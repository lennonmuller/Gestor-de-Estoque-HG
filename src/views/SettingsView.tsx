import React, { useState } from 'react';
import { Download, Lock, Plus, RefreshCw, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type {
  AppSettings,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
} from '../domain/types';

export function SettingsView({
  settings,
  categories,
  flavors,
  stores,
  hasDemoData,
  envManagedAuth,
  onSaveSettings,
  onAddCategory,
  onAddFlavor,
  onUpdateFlavor,
  onAddStore,
  onResetDemo,
  onClearDemo,
  onDownloadBackup,
  onRestoreBackup,
  onEnableAuth,
  onDisableAuth,
}: {
  settings: AppSettings;
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  hasDemoData: boolean;
  envManagedAuth: boolean;
  onSaveSettings: (payload: {
    shiftSplitDayPct: number;
    alertThresholds: { criticalDays: number; warningDays: number; attentionDays: number };
  }) => Promise<void>;
  onAddCategory: (name: string) => Promise<void>;
  onAddFlavor: (payload: {
    categoryId: string;
    name: string;
    dailyCapacity: number;
    sellingPrice: number | null;
  }) => Promise<void>;
  onUpdateFlavor: (
    id: string,
    payload: { sellingPrice?: number | null; dailyCapacity?: number }
  ) => Promise<void>;
  onAddStore: (payload: { name: string; city: string }) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onClearDemo: () => Promise<void>;
  onDownloadBackup: () => Promise<void>;
  onRestoreBackup: (data: unknown) => Promise<void>;
  onEnableAuth: (passcode: string) => Promise<void>;
  onDisableAuth: () => Promise<void>;
}) {
  const [dayPct, setDayPct] = useState<number>(settings.shiftSplitDayPct);
  const [critDays, setCritDays] = useState<number>(settings.alertThresholds.criticalDays);
  const [warnDays, setWarnDays] = useState<number>(settings.alertThresholds.warningDays);
  const [attDays, setAttDays] = useState<number>(settings.alertThresholds.attentionDays);

  const [newCatName, setNewCatName] = useState('');
  const [newFlCatId, setNewFlCatId] = useState(categories[0]?.id || '');
  const [newFlName, setNewFlName] = useState('');
  const [newFlCap, setNewFlCap] = useState(14);
  const [newFlPrice, setNewFlPrice] = useState('');

  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreCity, setNewStoreCity] = useState('Lisboa');
  const [newPasscode, setNewPasscode] = useState('');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runAction = async (fn: () => Promise<void>, successText: string) => {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await fn();
      setStatusMsg(successText);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Erro ao guardar alteração.');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await runAction(() => onRestoreBackup(parsed), 'Cópia de segurança restaurada com sucesso.');
    } catch {
      setErrorMsg('Ficheiro JSON de backup inválido.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {statusMsg ? (
        <div
          role="status"
          className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs font-medium text-[#166534]"
        >
          {statusMsg}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]"
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 1. Shift Distribution & Expiry Thresholds */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-[#1A241E]">
          Distribuição de Turnos e Alertas de Validade
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="set-day-pct" className="block text-xs font-semibold text-[#5B665F]">
              Turno Diurno (%)
            </label>
            <input
              id="set-day-pct"
              type="number"
              min={0}
              max={100}
              value={dayPct}
              onChange={(e) => setDayPct(Math.min(100, Math.max(0, Number(e.target.value))))}
              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm font-semibold"
            />
            <div className="text-[11px] text-[#5B665F]">
              Noturno automático: <span className="font-mono-num">{100 - dayPct}%</span>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="set-crit" className="block text-xs font-semibold text-[#5B665F]">
              Alerta Crítico (dias)
            </label>
            <input
              id="set-crit"
              type="number"
              min={0}
              value={critDays}
              onChange={(e) => setCritDays(Math.max(0, Number(e.target.value)))}
              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="set-warn" className="block text-xs font-semibold text-[#5B665F]">
              Validade Próxima (dias)
            </label>
            <input
              id="set-warn"
              type="number"
              min={0}
              value={warnDays}
              onChange={(e) => setWarnDays(Math.max(0, Number(e.target.value)))}
              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="set-att" className="block text-xs font-semibold text-[#5B665F]">
              Atenção Antecipada (dias)
            </label>
            <input
              id="set-att"
              type="number"
              min={0}
              value={attDays}
              onChange={(e) => setAttDays(Math.max(0, Number(e.target.value)))}
              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() =>
              runAction(
                () =>
                  onSaveSettings({
                    shiftSplitDayPct: dayPct,
                    alertThresholds: {
                      criticalDays: critDays,
                      warningDays: warnDays,
                      attentionDays: attDays,
                    },
                  }),
                'Parâmetros de turnos e alertas guardados na base de dados.'
              )
            }
            className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D]"
          >
            Guardar Parâmetros
          </button>
        </div>
      </section>

      {/* 2. Catalog Extensibility (Categories & Flavors) */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5">
        <div>
          <h2 className="font-display text-base font-bold text-[#1A241E]">
            Catálogo de Categorias, Sabores, Capacidade e Preço Opcional
          </h2>
          <p className="text-xs text-[#5B665F]">
            Adicione novos sabores ou categorias sem alterar código; preços de venda são opcionais
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 rounded-lg bg-[#F6F5F0] p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E4D3B]">
              Nova Categoria
            </h3>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Ex.: Águas Funcionais"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              />
              <button
                type="button"
                onClick={() =>
                  runAction(async () => {
                    await onAddCategory(newCatName);
                    setNewCatName('');
                  }, 'Categoria adicionada ao catálogo.')
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1E4D3B] px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar
              </button>
            </div>
          </div>

          <div className="min-w-0 rounded-lg bg-[#F6F5F0] p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E4D3B]">
              Novo Sabor
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Categoria do novo sabor"
                value={newFlCatId}
                onChange={(e) => setNewFlCatId(e.target.value)}
                className="h-9 min-w-0 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Nome do sabor"
                value={newFlName}
                onChange={(e) => setNewFlName(e.target.value)}
                className="h-9 min-w-0 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
              />
              <input
                type="number"
                min={1}
                placeholder="Capacidade/dia"
                value={newFlCap}
                onChange={(e) => setNewFlCap(Number(e.target.value))}
                className="font-mono-num h-9 min-w-0 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
              />
              <input
                type="number"
                step="0.01"
                min={0}
                placeholder="Preço € (opc.)"
                value={newFlPrice}
                onChange={(e) => setNewFlPrice(e.target.value)}
                className="font-mono-num h-9 min-w-0 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  runAction(async () => {
                    await onAddFlavor({
                      categoryId: newFlCatId,
                      name: newFlName,
                      dailyCapacity: newFlCap,
                      sellingPrice: newFlPrice ? Number(newFlPrice) : null,
                    });
                    setNewFlName('');
                    setNewFlPrice('');
                  }, 'Novo sabor adicionado.')
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" /> Criar Sabor
              </button>
            </div>
          </div>
        </div>

        {/* Inline capacity & optional selling price table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2DFD5] font-semibold text-[#5B665F]">
                <th className="py-2 pr-3">Categoria</th>
                <th className="px-3 py-2">Sabor</th>
                <th className="px-3 py-2">Capacidade Diária (un.)</th>
                <th className="pl-3 py-2">Preço de Venda (€ · Opcional)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DFD5]">
              {flavors.map((fl) => {
                const cat = categories.find((c) => c.id === fl.categoryId);
                return (
                  <tr key={fl.id}>
                    <td className="py-2 pr-3 text-[#5B665F]">{cat?.name}</td>
                    <td className="px-3 py-2 font-semibold text-[#1A241E]">{fl.name}</td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={1}
                        defaultValue={fl.dailyCapacity}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (v > 0 && v !== fl.dailyCapacity) {
                            void runAction(
                              () => onUpdateFlavor(fl.id, { dailyCapacity: v }),
                              `Capacidade de ${fl.name} atualizada.`
                            );
                          }
                        }}
                        className="font-mono-num h-8 w-24 rounded border border-[#E2DFD5] px-2"
                      />
                    </td>
                    <td className="pl-3 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        placeholder="Opcional (€)"
                        defaultValue={fl.sellingPrice ?? ''}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          const next = raw === '' ? null : Number(raw);
                          if (next !== fl.sellingPrice) {
                            void runAction(
                              () => onUpdateFlavor(fl.id, { sellingPrice: next }),
                              `Preço opcional de ${fl.name} atualizado.`
                            );
                          }
                        }}
                        className="font-mono-num h-8 w-28 rounded border border-[#E2DFD5] px-2.5"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Lisbon Stores + Backup / Demo Data + Private Access */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-[#1A241E]">
            Lojas Parceiras para Empréstimos
          </h2>
          <div className="space-y-1.5 text-sm">
            {stores.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F6F5F0] px-3 py-2"
              >
                <span className="font-medium">{s.name}</span>
                <span className="text-xs text-[#5B665F]">
                  {s.city} {s.isPrimary ? '· Unidade Principal' : ''}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Nova loja (ex.: Honest Greens Marquês)"
              value={newStoreName}
              onChange={(e) => setNewStoreName(e.target.value)}
              className="h-9 min-w-[160px] flex-1 rounded-lg border border-[#E2DFD5] px-3 text-xs"
            />
            <input
              type="text"
              placeholder="Cidade"
              value={newStoreCity}
              onChange={(e) => setNewStoreCity(e.target.value)}
              className="h-9 w-24 rounded-lg border border-[#E2DFD5] px-2.5 text-xs"
            />
            <button
              type="button"
              onClick={() =>
                runAction(async () => {
                  await onAddStore({ name: newStoreName, city: newStoreCity });
                  setNewStoreName('');
                }, 'Loja parceira adicionada.')
              }
              className="shrink-0 rounded-lg bg-[#1E4D3B] px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              Adicionar
            </button>
          </div>
        </section>

        <section className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5">
          <div className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Cópias de Segurança (SQLite) e Dados Demo
            </h2>
            <p className="text-xs text-[#5B665F]">
              Exporte ou restaure toda a base de dados em JSON, ou limpe os dados fictícios antes da operação real.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => runAction(onDownloadBackup, 'Backup JSON transferido.')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]"
              >
                <Download className="h-3.5 w-3.5" /> Exportar Backup
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]">
                <Upload className="h-3.5 w-3.5" />
                <span>Restaurar Backup</span>
                <input
                  type="file"
                  accept="application/json"
                  onChange={handleRestoreFile}
                  className="sr-only"
                />
              </label>

              {hasDemoData ? (
                <button
                  type="button"
                  onClick={() =>
                    runAction(onClearDemo, 'Dados de demonstração removidos. Loja pronta para operação real.')
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#C53030] hover:bg-[#FEE2E2]"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Limpar Dados Demo
                </button>
              ) : null}

              <button
                type="button"
                onClick={() =>
                  runAction(onResetDemo, 'Dados de demonstração repostos.')
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Repor Dados Demo
              </button>
            </div>
          </div>

          <div className="border-t border-[#E2DFD5] pt-4 space-y-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#1E4D3B]" />
              <h3 className="text-sm font-bold text-[#1A241E]">
                Acesso Privado da Loja
              </h3>
            </div>
            {settings.authEnabled ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#EAF2EE] px-3 py-2.5 text-xs">
                <span className="font-medium text-[#1E4D3B]">
                  Proteção por código ativa (verificada no servidor)
                </span>
                {!envManagedAuth ? (
                  <button
                    type="button"
                    onClick={() =>
                      runAction(onDisableAuth, 'Proteção por código desativada para modo local.')
                    }
                    className="rounded border border-[#1E4D3B] px-2.5 py-1 font-semibold text-[#1E4D3B] hover:bg-white"
                  >
                    Desativar Código
                  </button>
                ) : (
                  <span className="text-[#5B665F]">Gerido por STORE_ACCESS_CODE</span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  placeholder="Definir código de acesso (mín. 4 car.)"
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                  className="h-9 min-w-[180px] flex-1 rounded-lg border border-[#E2DFD5] px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    runAction(async () => {
                      await onEnableAuth(newPasscode);
                      setNewPasscode('');
                    }, 'Código de acesso privado ativado.')
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
                >
                  <Lock className="h-3.5 w-3.5" /> Ativar Proteção
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
