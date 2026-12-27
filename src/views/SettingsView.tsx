import React, { useState } from 'react';
import {
  Building2,
  Download,
  FolderOpen,
  HardDrive,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { ALLOWED_STORE_TIMEZONES } from '../domain/fefo';
import type {
  AppSettings,
  ProductCategory,
  ProductFlavor,
  RolePermissionsConfig,
  StoreUnit,
} from '../domain/types';

export function SettingsView({
  settings,
  categories,
  flavors,
  stores,
  hasDemoData,
  onSaveSettings,
  onAddCategory,
  onAddFlavor,
  onUpdateFlavor,
  onResetDemo,
  onClearDemo,
  onDownloadBackup,
  onRestoreBackup,
  onChangePassword,
}: {
  settings: AppSettings;
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  hasDemoData: boolean;
  onSaveSettings: (payload: {
    storeName: string;
    storeLocation: string;
    storeInternalCode: string;
    storeContactEmail: string;
    storeContactPhone: string;
    timezone: string;
    shiftSplitDayPct: number;
    shiftHoursLabel: string;
    alertThresholds: { criticalDays: number; warningDays: number; attentionDays: number };
    rolePermissions: RolePermissionsConfig;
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
  onResetDemo: () => Promise<void>;
  onClearDemo: () => Promise<void>;
  onDownloadBackup: () => Promise<void>;
  onRestoreBackup: (data: unknown) => Promise<void>;
  onChangePassword: (payload: { currentPassword: string; newPassword: string }) => Promise<void>;
}) {
  const [storeName, setStoreName] = useState(settings.storeName);
  const [storeLocation, setStoreLocation] = useState(settings.storeLocation);
  const [storeInternalCode, setStoreInternalCode] = useState(settings.storeInternalCode);
  const [storeContactEmail, setStoreContactEmail] = useState(settings.storeContactEmail);
  const [storeContactPhone, setStoreContactPhone] = useState(settings.storeContactPhone);
  const [timezone, setTimezone] = useState(settings.timezone || 'Europe/Lisbon');
  const [shiftHoursLabel, setShiftHoursLabel] = useState(settings.shiftHoursLabel);

  const [dayPct, setDayPct] = useState<number>(settings.shiftSplitDayPct);
  const [critDays, setCritDays] = useState<number>(settings.alertThresholds.criticalDays);
  const [warnDays, setWarnDays] = useState<number>(settings.alertThresholds.warningDays);
  const [attDays, setAttDays] = useState<number>(settings.alertThresholds.attentionDays);

  const [opPurchases, setOpPurchases] = useState(settings.rolePermissions.operatorCanAddPurchases);
  const [opLoanIn, setOpLoanIn] = useState(settings.rolePermissions.operatorCanAddExternalLoanIn);
  const [mgrCorrect, setMgrCorrect] = useState(settings.rolePermissions.managerCanCorrectOperations);

  const [newCatName, setNewCatName] = useState('');
  const [newFlCatId, setNewFlCatId] = useState(categories[0]?.id || '');
  const [newFlName, setNewFlName] = useState('');
  const [newFlCap, setNewFlCap] = useState(14);
  const [newFlPrice, setNewFlPrice] = useState('');

  const [currPw, setCurrPw] = useState('');
  const [nextPw, setNextPw] = useState('');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDemoAction, setConfirmDemoAction] = useState<'load' | 'clear' | null>(null);
  const isDesktop = typeof window !== 'undefined' && Boolean(window.desktopApp?.isDesktop);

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
      await runAction(() => onRestoreBackup(parsed), 'Cópia de segurança da unidade restaurada.');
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

      {/* 1. Dynamic Store Identity, Shifts, Alert Thresholds & Permissions */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-[#1E4D3B]" />
          <h2 className="font-display text-base font-bold text-[#1A241E]">
            Identidade da Unidade e Parâmetros Operacionais
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="st-name" className="block text-xs font-semibold text-[#5B665F]">
              Nome da Unidade
            </label>
            <input
              id="st-name"
              type="text"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-loc" className="block text-xs font-semibold text-[#5B665F]">
              Localização / Cidade
            </label>
            <input
              id="st-loc"
              type="text"
              value={storeLocation}
              onChange={(e) => setStoreLocation(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-code" className="block text-xs font-semibold text-[#5B665F]">
              Código Interno da Unidade
            </label>
            <input
              id="st-code"
              type="text"
              value={storeInternalCode}
              onChange={(e) => setStoreInternalCode(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-email" className="block text-xs font-semibold text-[#5B665F]">
              Email de Contacto da Unidade
            </label>
            <input
              id="st-email"
              type="email"
              value={storeContactEmail}
              onChange={(e) => setStoreContactEmail(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-phone" className="block text-xs font-semibold text-[#5B665F]">
              Telefone de Contacto
            </label>
            <input
              id="st-phone"
              type="text"
              value={storeContactPhone}
              onChange={(e) => setStoreContactPhone(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-hours" className="block text-xs font-semibold text-[#5B665F]">
              Horário dos Turnos
            </label>
            <input
              id="st-hours"
              type="text"
              value={shiftHoursLabel}
              onChange={(e) => setShiftHoursLabel(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="st-tz" className="block text-xs font-semibold text-[#5B665F]">
              Fuso Horário da Unidade
            </label>
            <select
              id="st-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
            >
              {ALLOWED_STORE_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
            <div className="mt-1 text-[11px] text-[#5B665F]">
              Usado para a baixa automática diária de lotes vencidos.
            </div>
          </div>
        </div>

        <div className="grid gap-4 border-t border-[#EFECE4] pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="set-day-pct" className="block text-xs font-semibold text-[#5B665F]">
              Turno Diurno (%)
            </label>
            <input
              id="set-day-pct"
              type="number"
              min={10}
              max={90}
              value={dayPct}
              onChange={(e) => setDayPct(Math.min(90, Math.max(10, Number(e.target.value))))}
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
              min={1}
              value={warnDays}
              onChange={(e) => setWarnDays(Math.max(1, Number(e.target.value)))}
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
              min={2}
              value={attDays}
              onChange={(e) => setAttDays(Math.max(2, Number(e.target.value)))}
              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>
        </div>

        <div className="space-y-2 border-t border-[#EFECE4] pt-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#1E4D3B]">
            <ShieldCheck className="h-4 w-4" />
            <span>Permissões configuráveis da unidade (verificadas no backend)</span>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#1A241E]">
            <input
              type="checkbox"
              checked={opPurchases}
              onChange={(e) => setOpPurchases(e.target.checked)}
            />
            <span>Permitir que Operadores registem entradas de compras</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-[#1A241E]">
            <input
              type="checkbox"
              checked={opLoanIn}
              onChange={(e) => setOpLoanIn(e.target.checked)}
            />
            <span>Permitir que Operadores registem empréstimos manuais recebidos</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-[#1A241E]">
            <input
              type="checkbox"
              checked={mgrCorrect}
              onChange={(e) => setMgrCorrect(e.target.checked)}
            />
            <span>Permitir que Gerentes corrijam movimentações no histórico</span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() =>
              runAction(
                () =>
                  onSaveSettings({
                    storeName,
                    storeLocation,
                    storeInternalCode,
                    storeContactEmail,
                    storeContactPhone,
                    timezone,
                    shiftSplitDayPct: dayPct,
                    shiftHoursLabel,
                    alertThresholds: {
                      criticalDays: critDays,
                      warningDays: warnDays,
                      attentionDays: attDays,
                    },
                    rolePermissions: {
                      operatorCanAddPurchases: opPurchases,
                      operatorCanAddExternalLoanIn: opLoanIn,
                      managerCanCorrectOperations: mgrCorrect,
                    },
                  }),
                'Identidade e parâmetros da unidade guardados no servidor.'
              )
            }
            className="rounded-lg bg-[#1E4D3B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#163B2D]"
          >
            Guardar Configurações
          </button>
        </div>
      </section>

      {/* 2. Catalog Extensibility */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5">
        <div>
          <h2 className="font-display text-base font-bold text-[#1A241E]">
            Catálogo Exclusivo de {settings.storeName}
          </h2>
          <p className="text-xs text-[#5B665F]">
            Cada unidade mantém o seu próprio catálogo de categorias, sabores, capacidades e preços.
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
                  }, 'Categoria adicionada ao catálogo da unidade.')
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
                className="inline-flex items-center gap-1 rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Criar Sabor
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2DFD5] font-semibold text-[#5B665F]">
                <th className="py-2 pr-3">Categoria</th>
                <th className="px-3 py-2">Sabor</th>
                <th className="px-3 py-2">Capacidade Diária</th>
                <th className="pl-3 py-2">Preço de Venda (€)</th>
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
                              `Preço de ${fl.name} atualizado.`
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

      {/* 3. Network Directory + Backup / Demo + Password Change */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-[#1A241E]">
            Diretório de Unidades na Rede
          </h2>
          <p className="text-xs text-[#5B665F]">
            Novas lojas são criadas pelo Administrador da Plataforma na Consola da Plataforma.
          </p>
          <div className="space-y-1.5 text-sm">
            {stores.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F6F5F0] px-3 py-2"
              >
                <span className="font-medium">{s.name}</span>
                <span className="text-xs text-[#5B665F]">
                  {s.location} {s.id === settings.primaryStoreId ? '· Unidade Atual' : ''}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5">
          <div className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Backup Isolado & Dados Demo ({settings.storeName})
            </h2>
            <p className="text-xs text-[#5B665F]">
              Exporta e restaura exclusivamente os dados desta unidade.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => runAction(onDownloadBackup, 'Backup JSON da unidade transferido.')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]"
              >
                <Download className="h-3.5 w-3.5" /> Exportar Backup
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]">
                <Upload className="h-3.5 w-3.5" />
                <span>Restaurar Backup</span>
                <input type="file" accept="application/json" onChange={handleRestoreFile} className="sr-only" />
              </label>
              {hasDemoData ? (
                <button
                  type="button"
                  onClick={() => setConfirmDemoAction('clear')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#C53030]"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Limpar Demo
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setConfirmDemoAction('load')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE4]"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Carregar Demo
              </button>
            </div>

            {confirmDemoAction ? (
              <div className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-2">
                <p className="font-medium">
                  {confirmDemoAction === 'clear'
                    ? 'Confirma que pretende remover todos os dados de demonstração? Os registos reais serão mantidos intactos.'
                    : 'Confirma que pretende carregar dados fictícios de demonstração? Serão claramente marcados como [Demo] e não substituem registos reais.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const action = confirmDemoAction;
                      setConfirmDemoAction(null);
                      if (action === 'clear') {
                        await runAction(onClearDemo, 'Dados de demonstração removidos.');
                      } else {
                        await runAction(onResetDemo, 'Dados de demonstração carregados.');
                      }
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold text-white ${
                      confirmDemoAction === 'clear'
                        ? 'bg-[#C53030] hover:bg-[#9B2C2C]'
                        : 'bg-[#1E4D3B] hover:bg-[#163B2D]'
                    }`}
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDemoAction(null)}
                    className="rounded-md border border-[#E2DFD5] bg-white px-3 py-1.5 text-xs font-semibold text-[#1A241E]"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : null}

            {isDesktop ? (
              <div className="mt-3 border-t border-[#EFECE4] pt-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#1E4D3B]">
                  <HardDrive className="h-3.5 w-3.5" />
                  <span>Cópia de Segurança Local (Aplicação Windows)</span>
                </div>
                <p className="text-[11px] text-[#5B665F]">
                  Os seus dados ficam guardados automaticamente em AppData\Roaming\GestorEstoqueHonestGreens (não são apagados ao atualizar ou desinstalar).
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      runAction(async () => {
                        const res = await window.desktopApp!.backupNow();
                        setStatusMsg(`Backup local criado: ${res.fileName} (integridade: ${res.integrity}).`);
                      }, 'Backup local criado com sucesso.')
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C7DCD1] bg-[#EAF2EE] px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#DCEAE2]"
                  >
                    <Download className="h-3.5 w-3.5" /> Criar Backup Agora
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runAction(async () => {
                        await window.desktopApp!.openBackupsFolder();
                      }, 'Pasta de backups aberta.')
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE4]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> Abrir Pasta de Backups
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runAction(async () => {
                        const check = await window.desktopApp!.checkIntegrity();
                        if (!check.ok) throw new Error(`Falha de integridade: ${check.detail}`);
                      }, 'Base de dados íntegra (PRAGMA integrity_check: ok).')
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE4]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" /> Verificar Integridade
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="border-t border-[#EFECE4] pt-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <KeyRound className="h-4 w-4 text-[#1E4D3B]" />
              <span>Alterar a minha palavra-passe</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="password"
                placeholder="Palavra-passe atual"
                value={currPw}
                onChange={(e) => setCurrPw(e.target.value)}
                className="h-9 rounded-lg border border-[#E2DFD5] px-3 text-xs"
              />
              <input
                type="password"
                placeholder="Nova (mín. 10 caracteres)"
                value={nextPw}
                onChange={(e) => setNextPw(e.target.value)}
                className="h-9 rounded-lg border border-[#E2DFD5] px-3 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(async () => {
                  await onChangePassword({ currentPassword: currPw, newPassword: nextPw });
                  setCurrPw('');
                  setNextPw('');
                }, 'Palavra-passe atualizada e outras sessões encerradas.')
              }
              className="rounded-lg border border-[#1E4D3B] px-3.5 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#F2F6F4]"
            >
              Atualizar palavra-passe
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
