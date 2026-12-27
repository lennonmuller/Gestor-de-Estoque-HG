import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { HorizontalBarChart } from '../components/Charts';
import { AnimatedDialog, SegmentedTabs } from '../components/Motion';
import { addDaysIso, isLotExpired } from '../domain/fefo';
import {
  computeFinancialMetrics,
  computeLossReportMetrics,
  computeWasteMetrics,
  LOSS_REASON_LABELS,
} from '../domain/reports';
import type {
  AppSettings,
  DailySalesLog,
  ExpiryCheckRunRecord,
  InventoryLossRecord,
  JuiceLot,
  LoanRecord,
  LossReason,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
  StoreUnit,
} from '../domain/types';
import { downloadCsvFile, downloadPdfReport } from '../utils/pdfExport';

type ReportTab = 'stock' | 'sales' | 'loans' | 'targets' | 'financial' | 'losses';

interface ExpiryCheckSummaryPayload {
  checkedDate: string;
  timezone: string;
  lotsProcessed: number;
  unitsWrittenOff: number;
  status: 'success' | 'failed';
  errorMessage: string | null;
}

const LOSS_REASONS: LossReason[] = [
  'expiry',
  'damage',
  'operational',
  'stock_adjustment',
  'other',
];

function formatEurOrMissing(value: number | null): string {
  return value !== null ? `€${value.toFixed(2)}` : 'Custo não informado';
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  if (!y || !m) return ym;
  return `${m}/${y.slice(2)}`;
}

export function ReportsView({
  categories,
  flavors,
  stores,
  lots,
  loans,
  salesLogs,
  operations,
  losses,
  lastExpiryCheck,
  targets,
  settings,
  refDate,
  canManageLosses,
  onRecordManualLoss,
  onReverseLoss,
  onRunExpiryCheck,
}: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  salesLogs: DailySalesLog[];
  operations: OperationRecord[];
  losses: InventoryLossRecord[];
  lastExpiryCheck: ExpiryCheckRunRecord | null;
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
  canManageLosses: boolean;
  onRecordManualLoss: (payload: {
    lotId: string;
    qty: number;
    reason: LossReason;
    notes: string;
  }) => Promise<void>;
  onReverseLoss: (lossId: string, reason: string) => Promise<void>;
  onRunExpiryCheck: () => Promise<ExpiryCheckSummaryPayload>;
}) {
  const [tab, setTab] = useState<ReportTab>('stock');
  const [startDate, setStartDate] = useState<string>(addDaysIso(refDate, -30));
  const [endDate, setEndDate] = useState<string>(refDate);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [flavorFilter, setFlavorFilter] = useState<string>('all');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [opTypeFilter, setOpTypeFilter] = useState<string>('all');
  const [lotFilter, setLotFilter] = useState<string>('');
  const [reasonFilter, setReasonFilter] = useState<string>('all');

  // Expiry check feedback state
  const [runningCheck, setRunningCheck] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Manual loss dialog state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualLotId, setManualLotId] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualReason, setManualReason] = useState<LossReason>('damage');
  const [manualNotes, setManualNotes] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);

  // Reversal dialog state
  const [reversingLoss, setReversingLoss] = useState<InventoryLossRecord | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversalError, setReversalError] = useState<string | null>(null);
  const [reversalSubmitting, setReversalSubmitting] = useState(false);

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const storeMap = new Map(stores.map((s) => [s.id, s.name]));

  const visibleFlavors = useMemo(
    () =>
      flavors.filter(
        (f) => f.active && (catFilter === 'all' || f.categoryId === catFilter)
      ),
    [flavors, catFilter]
  );

  const matchesFlavorAndCat = (fId: string) => {
    const fl = flavorMap.get(fId);
    if (!fl) return false;
    if (catFilter !== 'all' && fl.categoryId !== catFilter) return false;
    if (flavorFilter !== 'all' && fl.id !== flavorFilter) return false;
    return true;
  };

  const filteredLots = useMemo(
    () =>
      lots.filter(
        (l) =>
          matchesFlavorAndCat(l.flavorId) &&
          l.entryDate >= startDate &&
          l.entryDate <= endDate &&
          (storeFilter === 'all' || (l.originStoreId || settings.primaryStoreId) === storeFilter) &&
          (opTypeFilter === 'all' ||
            (opTypeFilter === 'purchase' && l.originType === 'purchase') ||
            (opTypeFilter === 'loan_in' && l.originType === 'loan_in') ||
            (opTypeFilter === 'return_in' && l.originType === 'return_in'))
      ),
    [lots, catFilter, flavorFilter, storeFilter, opTypeFilter, startDate, endDate]
  );

  const filteredSales = useMemo(
    () =>
      salesLogs.filter(
        (s) =>
          matchesFlavorAndCat(s.flavorId) &&
          s.saleDate >= startDate &&
          s.saleDate <= endDate &&
          (opTypeFilter === 'all' || opTypeFilter === 'sale')
      ),
    [salesLogs, catFilter, flavorFilter, opTypeFilter, startDate, endDate]
  );

  const filteredLoans = useMemo(
    () =>
      loans.filter(
        (l) =>
          matchesFlavorAndCat(l.flavorId) &&
          l.loanDate >= startDate &&
          l.loanDate <= endDate &&
          (storeFilter === 'all' || l.partnerStoreId === storeFilter) &&
          (opTypeFilter === 'all' ||
            (opTypeFilter === 'loan_in' && l.direction === 'owed_by_us') ||
            (opTypeFilter === 'loan_out' && l.direction === 'owed_to_us'))
      ),
    [loans, catFilter, flavorFilter, storeFilter, opTypeFilter, startDate, endDate]
  );

  const filteredLosses = useMemo(() => {
    const lotNeedle = lotFilter.trim().toLowerCase();
    return losses.filter((loss) => {
      if (loss.writeOffDate < startDate || loss.writeOffDate > endDate) return false;
      if (catFilter !== 'all' && loss.categoryId !== catFilter) return false;
      if (flavorFilter !== 'all' && loss.flavorId !== flavorFilter) return false;
      if (reasonFilter !== 'all' && loss.reason !== reasonFilter) return false;
      if (lotNeedle && !loss.lotId.toLowerCase().includes(lotNeedle)) return false;
      return true;
    });
  }, [losses, startDate, endDate, catFilter, flavorFilter, reasonFilter, lotFilter]);

  const activeSelectableLots = useMemo(
    () =>
      lots
        .filter((l) => l.qtyRemaining > 0 && (l.status ?? 'active') === 'active' && !isLotExpired(l, refDate))
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    [lots, refDate]
  );

  const selectedManualLot = useMemo(
    () => activeSelectableLots.find((l) => l.id === manualLotId) ?? null,
    [activeSelectableLots, manualLotId]
  );

  const waste = useMemo(
    () =>
      computeWasteMetrics({
        categories,
        flavors,
        lots: filteredLots,
        loans: filteredLoans,
        losses: filteredLosses,
        targets,
        settings,
        refDate,
      }),
    [categories, flavors, filteredLots, filteredLoans, filteredLosses, targets, settings, refDate]
  );

  const lossMetrics = useMemo(
    () =>
      computeLossReportMetrics({
        categories,
        flavors,
        lots: filteredLots,
        salesLogs: filteredSales,
        losses: filteredLosses,
        refDate,
      }),
    [categories, flavors, filteredLots, filteredSales, filteredLosses, refDate]
  );

  const financial = useMemo(
    () =>
      computeFinancialMetrics({
        categories,
        flavors: visibleFlavors,
        lots: filteredLots,
        salesLogs: filteredSales,
        refDate,
      }),
    [categories, visibleFlavors, filteredLots, filteredSales, refDate]
  );

  const openManualLossModal = () => {
    setManualError(null);
    const firstLot = activeSelectableLots[0]?.id ?? '';
    setManualLotId(firstLot);
    setManualQty('1');
    setManualReason('damage');
    setManualNotes('');
    setManualOpen(true);
  };

  const handleSubmitManualLoss = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const qtyNum = Number(manualQty);
    if (!manualLotId) {
      setManualError('Selecione um lote ativo disponível.');
      return;
    }
    if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
      setManualError('Informe uma quantidade inteira positiva.');
      return;
    }
    if (selectedManualLot && qtyNum > selectedManualLot.qtyRemaining) {
      setManualError(`Quantidade excede o saldo disponível do lote (${selectedManualLot.qtyRemaining} un.).`);
      return;
    }
    if (manualNotes.trim().length < 4) {
      setManualError('Indique uma justificação ou observação obrigatória (mínimo 4 caracteres).');
      return;
    }
    setManualSubmitting(true);
    try {
      await onRecordManualLoss({
        lotId: manualLotId,
        qty: qtyNum,
        reason: manualReason,
        notes: manualNotes.trim(),
      });
      setManualOpen(false);
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Erro ao registar perda manual.');
    } finally {
      setManualSubmitting(false);
    }
  };

  const handleSubmitReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingLoss) return;
    setReversalError(null);
    if (reversalReason.trim().length < 4) {
      setReversalError('Indique o motivo do estorno (mínimo 4 caracteres).');
      return;
    }
    setReversalSubmitting(true);
    try {
      await onReverseLoss(reversingLoss.id, reversalReason.trim());
      setReversingLoss(null);
      setReversalReason('');
    } catch (err) {
      setReversalError(err instanceof Error ? err.message : 'Erro ao estornar registo de perda.');
    } finally {
      setReversalSubmitting(false);
    }
  };

  const handleRunExpiryCheck = async () => {
    setRunningCheck(true);
    setCheckFeedback(null);
    try {
      const summary = await onRunExpiryCheck();
      if (summary.status === 'failed') {
        setCheckFeedback({
          tone: 'error',
          text: `Verificação falhou: ${summary.errorMessage || 'erro desconhecido'}`,
        });
      } else if (summary.lotsProcessed === 0) {
        setCheckFeedback({
          tone: 'ok',
          text: `Verificação concluída (${summary.checkedDate}, ${summary.timezone}): nenhum lote vencido pendente.`,
        });
      } else {
        setCheckFeedback({
          tone: 'ok',
          text: `${summary.lotsProcessed} lote(s) encerrado(s) e ${summary.unitsWrittenOff} un. baixadas por vencimento (${summary.checkedDate}).`,
        });
      }
    } catch (err) {
      setCheckFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Falha ao executar verificação de validades.',
      });
    } finally {
      setRunningCheck(false);
    }
  };

  const handleExport = (format: 'csv' | 'pdf') => {
    let title = '';
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let summaryLines: string[] = [];

    if (tab === 'stock') {
      title = 'Relatório de Estoque e Validades';
      headers = ['Lote', 'Categoria', 'Sabor', 'Disponível', 'Preço Unit.', 'Valor (Venda)', 'Validade', 'Estado', 'Origem'];
      rows = filteredLots.map((l) => {
        const fl = flavorMap.get(l.flavorId);
        const expired = l.qtyRemaining > 0 && isLotExpired(l, refDate);
        const unitPrice = fl?.sellingPrice ?? null;
        const retailTotal = !expired && unitPrice !== null ? unitPrice * l.qtyRemaining : null;
        return [
          l.id,
          fl ? catMap.get(fl.categoryId) || '' : '',
          fl?.name || l.flavorId,
          l.qtyRemaining,
          unitPrice !== null ? `EUR ${unitPrice.toFixed(2)}` : '-',
          retailTotal !== null ? `EUR ${retailTotal.toFixed(2)}` : '-',
          l.expiryDate,
          expired ? 'Vencido' : l.qtyRemaining === 0 ? 'Esgotado' : 'Válido',
          l.originType === 'purchase'
            ? 'Compra'
            : storeMap.get(l.originStoreId || '') || l.originType,
        ];
      });
    } else if (tab === 'sales') {
      title = 'Relatório de Vendas por Turno';
      headers = ['Data', 'Categoria', 'Sabor', 'Vendidas', 'Diurno', 'Noturno', 'Meta'];
      rows = filteredSales.map((s) => {
        const fl = flavorMap.get(s.flavorId);
        return [
          s.saleDate,
          fl ? catMap.get(fl.categoryId) || '' : '',
          fl?.name || s.flavorId,
          s.qtySold,
          s.qtyDayShift,
          s.qtyNightShift,
          s.targetAtClose ?? '-',
        ];
      });
    } else if (tab === 'loans') {
      title = 'Relatório de Empréstimos entre Lojas';
      headers = ['Direção', 'Loja Parceira', 'Sabor', 'Data', 'Total', 'Devolvido', 'Pendente', 'Estado'];
      rows = filteredLoans.map((l) => {
        const fl = flavorMap.get(l.flavorId);
        return [
          l.direction === 'owed_by_us' ? 'Devemos' : 'Devem-nos',
          storeMap.get(l.partnerStoreId) || l.partnerStoreId,
          fl?.name || l.flavorId,
          l.loanDate,
          l.qtyTotal,
          l.qtyReturned,
          Math.max(0, l.qtyTotal - l.qtyReturned),
          l.status,
        ];
      });
    } else if (tab === 'targets') {
      title = 'Relatório de Metas e Desperdício';
      headers = ['Categoria', 'Sabor', 'Estoque Válido', 'Meta Hoje', 'Diurno', 'Noturno', 'Vendido Hoje', 'Vencidos'];
      rows = targets
        .filter((t) => matchesFlavorAndCat(t.flavorId))
        .map((t) => [
          t.categoryName,
          t.flavorName,
          t.availableQty,
          t.dailyTarget,
          t.dayShiftTarget,
          t.nightShiftTarget,
          t.soldToday,
          t.expiredQty,
        ]);
      summaryLines = [
        `Desperdício vencido no período: ${waste.expiredUnits} un. · Transferidos antes de vencer: ${waste.transferredBeforeExpiryUnits} un.`,
      ];
    } else if (tab === 'losses') {
      title = 'Relatório de Perdas e Desperdício';
      headers = [
        'Data Baixa',
        'Categoria',
        'Sabor',
        'Lote',
        'Validade',
        'Motivo',
        'Origem',
        'Qtd Perdida',
        'Custo Unit.',
        'Custo Estimado',
        'Estado',
        'Observações',
      ];
      rows = filteredLosses.map((loss) => [
        loss.writeOffDate,
        loss.categoryNameSnapshot || '—',
        loss.flavorNameSnapshot,
        loss.lotId,
        loss.expiryDate,
        LOSS_REASON_LABELS[loss.reason] || loss.reason,
        loss.source === 'auto_expiry' ? 'Baixa Automática' : 'Manual',
        loss.qtyLost,
        loss.unitCost !== null ? `EUR ${loss.unitCost.toFixed(2)}` : 'Custo não informado',
        loss.totalEstimatedLoss !== null
          ? `EUR ${loss.totalEstimatedLoss.toFixed(2)}`
          : 'Custo não informado',
        loss.status === 'active' ? 'Ativa' : 'Estornada',
        loss.status === 'reversed' && loss.reversalReason
          ? `ESTORNADA: ${loss.reversalReason}`
          : loss.notes || '',
      ]);
      summaryLines = [
        `Total perdido (ativas): ${lossMetrics.totalLostQty} un. · Por vencimento: ${lossMetrics.expiryLostQty} un. · Lotes afetados: ${lossMetrics.affectedLotsCount}`,
        `Perda financeira estimada: ${
          lossMetrics.estimatedFinancialLoss !== null
            ? `EUR ${lossMetrics.estimatedFinancialLoss.toFixed(2)}`
            : 'Custo não informado'
        } · Desperdício vs entradas: ${lossMetrics.wastePctVsEntries}%`,
      ];
    } else {
      title = 'Relatório Financeiro (Preços e Custos)';
      headers = ['Categoria', 'Sabor', 'Estoque', 'Preço Venda', 'Valor Est. (Venda)', 'Custo Unit.', 'Vendidas', 'Receita Est.', 'CMV', 'Margem'];
      rows = financial.byFlavor.map((f) => [
        f.categoryName,
        f.flavorName,
        f.availableQty,
        f.sellingPrice !== null ? `EUR ${f.sellingPrice.toFixed(2)}` : '-',
        f.stockRetailValue !== null ? `EUR ${f.stockRetailValue.toFixed(2)}` : '-',
        f.avgUnitCost !== null ? `EUR ${f.avgUnitCost.toFixed(2)}` : '-',
        f.soldQty,
        f.revenue !== null ? `EUR ${f.revenue.toFixed(2)}` : '-',
        f.cogs !== null ? `EUR ${f.cogs.toFixed(2)}` : '-',
        f.margin !== null ? `EUR ${f.margin.toFixed(2)}` : '-',
      ]);
      summaryLines = [
        `Valor estoque (venda): EUR ${(financial.inventoryRetailValue ?? 0).toFixed(2)} · Receita estimada: EUR ${(financial.estimatedRevenue ?? 0).toFixed(2)} · Compras registadas: EUR ${financial.totalPurchaseSpend.toFixed(2)}`,
      ];
    }

    const slug = (settings.storeInternalCode || settings.primaryStoreId || 'unidade')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    const baseName = `sumos-${slug}-${tab}-${refDate}`;
    if (format === 'csv') {
      downloadCsvFile(`${baseName}.csv`, headers, rows);
    } else {
      downloadPdfReport({
        filename: `${baseName}.pdf`,
        title: `${title} — ${settings.storeName}`,
        subtitle: `Período: ${startDate} a ${endDate} · Operações no período: ${operations.length}`,
        storeLabel: `${settings.storeName}${settings.storeLocation ? `, ${settings.storeLocation}` : ''}`,
        headers,
        rows,
        summaryLines,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Filters & Export Bar */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            ariaLabel="Separadores de relatórios"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'stock', label: 'Estoque' },
              { id: 'sales', label: 'Vendas' },
              { id: 'loans', label: 'Empréstimos' },
              { id: 'targets', label: 'Metas e Desperdício' },
              { id: 'losses', label: 'Perdas e Desperdício' },
              { id: 'financial', label: 'Financeiro' },
            ]}
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#1E4D3B]" />
              <span>Exportar CSV</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>Exportar PDF</span>
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="rep-start" className="block text-[11px] font-semibold text-[#5B665F]">
              Início
            </label>
            <input
              id="rep-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="font-mono-num mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] px-2.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor="rep-end" className="block text-[11px] font-semibold text-[#5B665F]">
              Fim
            </label>
            <input
              id="rep-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="font-mono-num mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] px-2.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor="rep-cat" className="block text-[11px] font-semibold text-[#5B665F]">
              Categoria
            </label>
            <select
              id="rep-cat"
              value={catFilter}
              onChange={(e) => {
                setCatFilter(e.target.value);
                setFlavorFilter('all');
              }}
              className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
            >
              <option value="all">Todas</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rep-flavor" className="block text-[11px] font-semibold text-[#5B665F]">
              Sabor
            </label>
            <select
              id="rep-flavor"
              value={flavorFilter}
              onChange={(e) => setFlavorFilter(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
            >
              <option value="all">Todos</option>
              {visibleFlavors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          {tab === 'losses' ? (
            <>
              <div>
                <label htmlFor="rep-lot" className="block text-[11px] font-semibold text-[#5B665F]">
                  Lote
                </label>
                <input
                  id="rep-lot"
                  type="text"
                  value={lotFilter}
                  onChange={(e) => setLotFilter(e.target.value)}
                  placeholder="Filtrar código do lote"
                  className="font-mono-num mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] px-2.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="rep-reason" className="block text-[11px] font-semibold text-[#5B665F]">
                  Motivo da perda
                </label>
                <select
                  id="rep-reason"
                  value={reasonFilter}
                  onChange={(e) => setReasonFilter(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
                >
                  <option value="all">Todos os motivos</option>
                  {LOSS_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {LOSS_REASON_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div>
                <label htmlFor="rep-store" className="block text-[11px] font-semibold text-[#5B665F]">
                  Loja
                </label>
                <select
                  id="rep-store"
                  value={storeFilter}
                  onChange={(e) => setStoreFilter(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
                >
                  <option value="all">Todas as Lojas</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rep-optype" className="block text-[11px] font-semibold text-[#5B665F]">
                  Tipo de movimentação
                </label>
                <select
                  id="rep-optype"
                  value={opTypeFilter}
                  onChange={(e) => setOpTypeFilter(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#E2DFD5] bg-white px-2.5 text-xs"
                >
                  <option value="all">Todas</option>
                  <option value="purchase">Compra</option>
                  <option value="sale">Venda FEFO</option>
                  <option value="loan_in">Empréstimo Recebido</option>
                  <option value="loan_out">Empréstimo Enviado</option>
                  <option value="return_in">Devolução Recebida</option>
                </select>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Report Data Content */}
      <section key={tab} className="animate-view-enter rounded-xl border border-[#E2DFD5] bg-white p-5">
        {tab === 'stock' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                  <th className="py-2 pr-3">Lote</th>
                  <th className="px-3 py-2">Categoria / Sabor</th>
                  <th className="px-3 py-2 text-right">Disponível</th>
                  <th className="px-3 py-2 text-right">Preço Unit.</th>
                  <th className="px-3 py-2 text-right">Valor (Venda)</th>
                  <th className="px-3 py-2">Validade</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="pl-3 py-2">Origem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2DFD5]">
                {filteredLots.map((l) => {
                  const fl = flavorMap.get(l.flavorId);
                  const expired = l.qtyRemaining > 0 && isLotExpired(l, refDate);
                  const unitPrice = fl?.sellingPrice ?? null;
                  const retailTotal = !expired && unitPrice !== null ? unitPrice * l.qtyRemaining : null;
                  return (
                    <tr key={l.id}>
                      <td className="font-mono-num py-2.5 pr-3 text-xs">{l.id}</td>
                      <td className="px-3 py-2.5">
                        {fl ? catMap.get(fl.categoryId) : ''} · <strong>{fl?.name}</strong>
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right font-semibold">
                        {l.qtyRemaining}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-xs">
                        {unitPrice !== null ? `€${unitPrice.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right text-xs font-semibold text-[#1E4D3B]">
                        {retailTotal !== null ? `€${retailTotal.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-xs">{l.expiryDate}</td>
                      <td className="px-3 py-2.5 text-xs">
                        {expired ? (
                          <span className="font-semibold text-[#C53030]">Vencido</span>
                        ) : l.qtyRemaining === 0 ? (
                          <span className="text-[#5B665F]">Esgotado</span>
                        ) : (
                          <span className="font-semibold text-[#15803D]">Válido</span>
                        )}
                      </td>
                      <td className="pl-3 py-2.5 text-xs text-[#5B665F]">
                        {l.originType === 'purchase'
                          ? 'Compra'
                          : storeMap.get(l.originStoreId || '') || l.originType}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'sales' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                  <th className="py-2 pr-3">Data</th>
                  <th className="px-3 py-2">Categoria / Sabor</th>
                  <th className="px-3 py-2 text-right">Vendidas</th>
                  <th className="px-3 py-2 text-right">Turno Diurno</th>
                  <th className="px-3 py-2 text-right">Turno Noturno</th>
                  <th className="pl-3 py-2 text-right">Meta do Dia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2DFD5]">
                {filteredSales.map((s) => {
                  const fl = flavorMap.get(s.flavorId);
                  return (
                    <tr key={s.id}>
                      <td className="font-mono-num py-2.5 pr-3 text-xs">{s.saleDate}</td>
                      <td className="px-3 py-2.5">
                        {fl ? catMap.get(fl.categoryId) : ''} · <strong>{fl?.name}</strong>
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right font-semibold">
                        {s.qtySold}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right">{s.qtyDayShift}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right">{s.qtyNightShift}</td>
                      <td className="font-mono-num pl-3 py-2.5 text-right text-[#5B665F]">
                        {s.targetAtClose ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'loans' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                  <th className="py-2 pr-3">Tipo</th>
                  <th className="px-3 py-2">Loja Parceira</th>
                  <th className="px-3 py-2">Sabor</th>
                  <th className="px-3 py-2">Data</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right">Devolvido</th>
                  <th className="pl-3 py-2 text-right">Pendente</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2DFD5]">
                {filteredLoans.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3 text-xs font-semibold">
                      {l.direction === 'owed_by_us' ? 'Recebido (Devemos)' : 'Enviado (Devem-nos)'}
                    </td>
                    <td className="px-3 py-2.5">
                      {storeMap.get(l.partnerStoreId) || l.partnerStoreId}
                    </td>
                    <td className="px-3 py-2.5">{flavorMap.get(l.flavorId)?.name || l.flavorId}</td>
                    <td className="font-mono-num px-3 py-2.5 text-xs">{l.loanDate}</td>
                    <td className="font-mono-num px-3 py-2.5 text-right">{l.qtyTotal}</td>
                    <td className="font-mono-num px-3 py-2.5 text-right">{l.qtyReturned}</td>
                    <td className="font-mono-num pl-3 py-2.5 text-right font-semibold">
                      {Math.max(0, l.qtyTotal - l.qtyReturned)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'targets' ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Unidades Vencidas</div>
                <div className="font-mono-num text-xl font-bold text-[#C53030]">
                  {waste.expiredUnits} un.
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Transferidas Antes de Vencer</div>
                <div className="font-mono-num text-xl font-bold text-[#15803D]">
                  {waste.transferredBeforeExpiryUnits} un.
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Valor Estimado Desperdício</div>
                <div className="font-mono-num text-xl font-bold text-[#1A241E]">
                  {waste.expiredValue !== null ? `€${waste.expiredValue.toFixed(2)}` : 'Sem custo'}
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                    <th className="py-2 pr-3">Produto</th>
                    <th className="px-3 py-2 text-right">Estoque</th>
                    <th className="px-3 py-2 text-right">Meta Hoje</th>
                    <th className="px-3 py-2 text-right">Diurno</th>
                    <th className="px-3 py-2 text-right">Noturno</th>
                    <th className="px-3 py-2 text-right">Vendido</th>
                    <th className="pl-3 py-2 text-right">Vencidos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2DFD5]">
                  {targets
                    .filter((t) => matchesFlavorAndCat(t.flavorId))
                    .map((t) => (
                      <tr key={t.flavorId}>
                        <td className="py-2.5 pr-3">
                          {t.categoryName} · <strong>{t.flavorName}</strong>
                        </td>
                        <td className="font-mono-num px-3 py-2.5 text-right">{t.availableQty}</td>
                        <td className="font-mono-num px-3 py-2.5 text-right font-semibold">
                          {t.dailyTarget}
                        </td>
                        <td className="font-mono-num px-3 py-2.5 text-right">{t.dayShiftTarget}</td>
                        <td className="font-mono-num px-3 py-2.5 text-right">{t.nightShiftTarget}</td>
                        <td className="font-mono-num px-3 py-2.5 text-right">{t.soldToday}</td>
                        <td className="font-mono-num pl-3 py-2.5 text-right text-[#C53030]">
                          {t.expiredQty}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {tab === 'financial' ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-lg bg-[#EAF2EE] p-3">
                <div className="text-xs text-[#1E4D3B]">Valor Estoque (Venda)</div>
                <div className="font-mono-num text-lg font-bold text-[#1E4D3B]">
                  {financial.inventoryRetailValue !== null
                    ? `€${financial.inventoryRetailValue.toFixed(2)}`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Receita Estimada</div>
                <div className="font-mono-num text-lg font-bold text-[#1E4D3B]">
                  {financial.estimatedRevenue !== null
                    ? `€${financial.estimatedRevenue.toFixed(2)}`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Compras Registadas</div>
                <div className="font-mono-num text-lg font-bold">
                  €{financial.totalPurchaseSpend.toFixed(2)}
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Custo do Estoque Atual</div>
                <div className="font-mono-num text-lg font-bold">
                  €{financial.inventoryCostValue.toFixed(2)}
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F5F0] p-3">
                <div className="text-xs text-[#5B665F]">Margem Estimada</div>
                <div className="font-mono-num text-lg font-bold text-[#1E4D3B]">
                  {financial.estimatedMargin !== null
                    ? `€${financial.estimatedMargin.toFixed(2)}`
                    : 'Sem custo registado'}
                </div>
              </div>
            </div>

            {!financial.hasCostData ? (
              <p className="text-xs text-[#5B665F]">
                Nota: Os preços de venda fixos estão ativos (Cold Pressed €5,25 · Kombucha €4,45 · Shots €3,95). Indique o custo total ao registar compras para calcular também CMV e margem.
              </p>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                    <th className="py-2 pr-3">Produto</th>
                    <th className="px-3 py-2 text-right">Estoque</th>
                    <th className="px-3 py-2 text-right">Preço Venda</th>
                    <th className="px-3 py-2 text-right">Valor Est. (Venda)</th>
                    <th className="px-3 py-2 text-right">Custo Unit.</th>
                    <th className="px-3 py-2 text-right">Vendidas</th>
                    <th className="px-3 py-2 text-right">Receita Est.</th>
                    <th className="px-3 py-2 text-right">CMV</th>
                    <th className="pl-3 py-2 text-right">Margem Est.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2DFD5]">
                  {financial.byFlavor.map((f) => (
                    <tr key={f.flavorId}>
                      <td className="py-2.5 pr-3">
                        {f.categoryName} · <strong>{f.flavorName}</strong>
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right">{f.availableQty}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right">
                        {f.sellingPrice !== null ? `€${f.sellingPrice.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right font-semibold text-[#1E4D3B]">
                        {f.stockRetailValue !== null ? `€${f.stockRetailValue.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right">
                        {f.avgUnitCost !== null ? `€${f.avgUnitCost.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right">{f.soldQty}</td>
                      <td className="font-mono-num px-3 py-2.5 text-right">
                        {f.revenue !== null ? `€${f.revenue.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num px-3 py-2.5 text-right">
                        {f.cogs !== null ? `€${f.cogs.toFixed(2)}` : '—'}
                      </td>
                      <td className="font-mono-num pl-3 py-2.5 text-right font-semibold">
                        {f.margin !== null ? `€${f.margin.toFixed(2)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {tab === 'losses' ? (
          <div className="space-y-6">
            {/* Losses Header & Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD5] pb-4">
              <div>
                <h2 className="text-base font-bold text-[#1A241E]">
                  Relatório de Perdas e Desperdício
                </h2>
                <p className="mt-0.5 text-xs text-[#5B665F]">
                  {lastExpiryCheck ? (
                    <>
                      Última verificação automática:{' '}
                      <span className="font-mono-num font-medium text-[#1A241E]">
                        {lastExpiryCheck.checkedDate}
                      </span>{' '}
                      ({settings.timezone}) ·{' '}
                      <span
                        className={
                          lastExpiryCheck.status === 'failed'
                            ? 'font-semibold text-[#C53030]'
                            : 'font-semibold text-[#15803D]'
                        }
                      >
                        {lastExpiryCheck.status === 'failed'
                          ? `Falhou: ${lastExpiryCheck.errorMessage || 'erro'}`
                          : `${lastExpiryCheck.lotsProcessed} lote(s) encerrado(s)`}
                      </span>
                    </>
                  ) : (
                    <>Fuso horário da unidade: {settings.timezone}. Nenhuma verificação registada ainda.</>
                  )}
                </p>
              </div>

              {canManageLosses ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunExpiryCheck}
                    disabled={runningCheck}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4] disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-[#1E4D3B] ${runningCheck ? 'animate-spin' : ''}`} />
                    <span>{runningCheck ? 'A verificar...' : 'Executar verificação agora'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={openManualLossModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#C53030] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#9B2C2C] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Registar Perda Manual</span>
                  </button>
                </div>
              ) : null}
            </div>

            {checkFeedback ? (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  checkFeedback.tone === 'error'
                    ? 'border-[#F5C6C6] bg-[#FEF2F2] text-[#991B1B]'
                    : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                }`}
              >
                {checkFeedback.text}
              </div>
            ) : null}

            {/* 7 KPIs */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-[#E2DFD5] bg-[#FEF2F2]/60 p-3.5">
                <div className="text-[11px] font-semibold text-[#991B1B]">Total Perdido</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-[#C53030]">
                  {lossMetrics.totalLostQty} un.
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B665F]">Baixas ativas no período</div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3.5">
                <div className="text-[11px] font-semibold text-[#5B665F]">Perdas por Vencimento</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-[#1A241E]">
                  {lossMetrics.expiryLostQty} un.
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B665F]">Baixas automáticas e manuais</div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3.5">
                <div className="text-[11px] font-semibold text-[#5B665F]">Perda Financeira Estimada</div>
                <div
                  className={`font-mono-num mt-1 font-bold ${
                    lossMetrics.estimatedFinancialLoss !== null
                      ? 'text-2xl text-[#1A241E]'
                      : 'text-sm text-[#5B665F]'
                  }`}
                >
                  {formatEurOrMissing(lossMetrics.estimatedFinancialLoss)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B665F]">Baseada apenas no custo de compra</div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3.5">
                <div className="text-[11px] font-semibold text-[#5B665F]">Lotes Afetados</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-[#1A241E]">
                  {lossMetrics.affectedLotsCount}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5B665F]">Lotes distintos com perdas</div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3.5">
                <div className="text-[11px] font-semibold text-[#5B665F]">Sabor com Maior Perda</div>
                <div className="mt-1 truncate text-base font-bold text-[#1A241E]">
                  {lossMetrics.topLostFlavor ? lossMetrics.topLostFlavor.name : 'Sem perdas'}
                </div>
                <div className="font-mono-num mt-0.5 text-[11px] text-[#5B665F]">
                  {lossMetrics.topLostFlavor ? `${lossMetrics.topLostFlavor.qty} un.` : '0 un.'}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3.5">
                <div className="text-[11px] font-semibold text-[#5B665F]">Categoria com Maior Desperdício</div>
                <div className="mt-1 truncate text-base font-bold text-[#1A241E]">
                  {lossMetrics.topWasteCategory ? lossMetrics.topWasteCategory.name : 'Sem perdas'}
                </div>
                <div className="font-mono-num mt-0.5 text-[11px] text-[#5B665F]">
                  {lossMetrics.topWasteCategory ? `${lossMetrics.topWasteCategory.qty} un.` : '0 un.'}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2DFD5] bg-[#EAF2EE]/60 p-3.5 sm:col-span-2">
                <div className="text-[11px] font-semibold text-[#1E4D3B]">% Desperdício vs Entradas</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-mono-num text-2xl font-bold text-[#1E4D3B]">
                    {lossMetrics.wastePctVsEntries}%
                  </span>
                  <span className="text-xs text-[#5B665F]">
                    ({lossMetrics.totalLostQty} un. perdidas de {lossMetrics.totalEnteredQty} un. entradas)
                  </span>
                </div>
              </div>
            </div>

            {/* 6 Charts Grid */}
            <div className="grid gap-4 lg:grid-cols-2">
              {/* Chart 1: Monthly lost qty evolution */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  1. Evolução mensal de perdas (un.)
                </h3>
                {lossMetrics.byMonth.length === 0 ? (
                  <p className="py-8 text-xs text-[#5B665F]">Sem dados no período selecionado.</p>
                ) : (
                  (() => {
                    const maxMonthlyQty = Math.max(1, ...lossMetrics.byMonth.map((m) => m.qtyLost));
                    return (
                      <div className="mt-4 flex h-40 items-end gap-2 overflow-x-auto pb-1">
                        {lossMetrics.byMonth.map((m) => {
                          const pct = m.qtyLost > 0 ? Math.max(8, Math.round((m.qtyLost / maxMonthlyQty) * 100)) : 0;
                          return (
                            <div
                              key={m.month}
                              className="flex min-w-[44px] flex-1 flex-col items-center justify-end gap-1.5"
                            >
                              <span className="font-mono-num text-[10px] font-semibold text-[#1A241E]">
                                {m.qtyLost}
                              </span>
                              <div className="flex h-24 w-full max-w-[36px] items-end rounded-t-md bg-[#E2DFD5]/60">
                                {pct > 0 ? (
                                  <div
                                    className="w-full rounded-t-md bg-[#C53030]"
                                    style={{ height: `${pct}%` }}
                                    title={`${m.month}: ${m.qtyLost} un. perdidas`}
                                  />
                                ) : null}
                              </div>
                              <span className="font-mono-num text-[10px] text-[#5B665F]">
                                {formatMonthLabel(m.month)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>

              {/* Chart 2: Losses by category */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  2. Perdas por categoria
                </h3>
                <HorizontalBarChart
                  emptyLabel="Sem perdas por categoria no período."
                  items={lossMetrics.byCategory.map((c) => ({
                    label: c.name,
                    sub: c.value !== null ? `€${c.value.toFixed(2)}` : 'Custo não informado',
                    value: c.qty,
                    tone: 'red',
                  }))}
                />
              </div>

              {/* Chart 3: Losses by flavor */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  3. Perdas por sabor
                </h3>
                <HorizontalBarChart
                  emptyLabel="Sem perdas por sabor no período."
                  items={lossMetrics.byFlavor.slice(0, 8).map((f) => ({
                    label: f.name,
                    sub: `${f.categoryName}${f.value !== null ? ` · €${f.value.toFixed(2)}` : ''}`,
                    value: f.qty,
                    tone: 'orange',
                  }))}
                />
              </div>

              {/* Chart 4: Losses by reason */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  4. Perdas por motivo
                </h3>
                <HorizontalBarChart
                  emptyLabel="Sem perdas registadas no período."
                  items={lossMetrics.byReason.map((r) => ({
                    label: r.label,
                    sub: r.value !== null ? `€${r.value.toFixed(2)}` : 'Custo não informado',
                    value: r.qty,
                    tone: r.reason === 'expiry' ? 'red' : 'yellow',
                  }))}
                />
              </div>

              {/* Chart 5: Bought vs Sold vs Lost comparison */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  5. Comparativo: Comprado vs Vendido vs Perdido
                </h3>
                {(() => {
                  const { boughtQty, soldQty, lostQty } = lossMetrics.comparison;
                  const maxComp = Math.max(1, boughtQty, soldQty, lostQty);
                  const rows = [
                    { label: 'Entradas / Comprado', value: boughtQty, color: 'bg-[#1E4D3B]' },
                    { label: 'Vendido (FEFO)', value: soldQty, color: 'bg-[#4E8C6F]' },
                    { label: 'Perdido (Baixas ativas)', value: lostQty, color: 'bg-[#C53030]' },
                  ];
                  return (
                    <div className="space-y-3.5 pt-2">
                      {rows.map((row) => {
                        const pct = row.value > 0 ? Math.max(4, Math.round((row.value / maxComp) * 100)) : 0;
                        return (
                          <div key={row.label} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[#1A241E]">{row.label}</span>
                              <span className="font-mono-num font-bold text-[#1A241E]">
                                {row.value} un.
                              </span>
                            </div>
                            <div className="h-3 w-full overflow-hidden rounded-full bg-[#E2DFD5]">
                              {pct > 0 ? (
                                <div
                                  className={`h-full rounded-full ${row.color}`}
                                  style={{ width: `${pct}%` }}
                                />
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* Chart 6: Monthly financial cost evolution */}
              <div className="rounded-xl border border-[#E2DFD5] bg-[#F6F5F0]/50 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#5B665F]">
                  6. Evolução mensal do custo financeiro estimado (€)
                </h3>
                {lossMetrics.byMonth.length === 0 ? (
                  <p className="py-8 text-xs text-[#5B665F]">Sem dados no período selecionado.</p>
                ) : !lossMetrics.hasAnyCostedLoss ? (
                  <div className="flex h-36 flex-col items-center justify-center rounded-lg border border-dashed border-[#D5D1C5] bg-white/60 px-4 text-center">
                    <AlertTriangle className="h-5 w-5 text-[#D97706]" />
                    <p className="mt-2 text-xs font-semibold text-[#1A241E]">Custo não informado</p>
                    <p className="mt-1 text-[11px] text-[#5B665F]">
                      Os lotes perdidos no período não possuem custo de compra registado. Nunca é usado preço de venda como custo.
                    </p>
                  </div>
                ) : (
                  (() => {
                    const maxVal = Math.max(
                      1,
                      ...lossMetrics.byMonth.map((m) => m.financialLoss ?? 0)
                    );
                    return (
                      <div className="mt-4 flex h-40 items-end gap-2 overflow-x-auto pb-1">
                        {lossMetrics.byMonth.map((m) => {
                          const val = m.financialLoss;
                          const pct = val !== null && val > 0 ? Math.max(8, Math.round((val / maxVal) * 100)) : 0;
                          return (
                            <div
                              key={m.month}
                              className="flex min-w-[48px] flex-1 flex-col items-center justify-end gap-1.5"
                            >
                              <span className="font-mono-num text-[10px] font-semibold text-[#1A241E]">
                                {val !== null ? `€${val.toFixed(0)}` : 'N/I'}
                              </span>
                              <div className="flex h-24 w-full max-w-[36px] items-end rounded-t-md bg-[#E2DFD5]/60">
                                {pct > 0 ? (
                                  <div
                                    className="w-full rounded-t-md bg-[#D97706]"
                                    style={{ height: `${pct}%` }}
                                    title={
                                      val !== null
                                        ? `${m.month}: €${val.toFixed(2)}`
                                        : `${m.month}: Custo não informado`
                                    }
                                  />
                                ) : null}
                              </div>
                              <span className="font-mono-num text-[10px] text-[#5B665F]">
                                {formatMonthLabel(m.month)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>
            </div>

            {/* Detailed Loss History Table */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#1A241E]">
                  Histórico Detalhado de Perdas ({filteredLosses.length})
                </h3>
                <span className="text-[11px] text-[#5B665F]">
                  Registos não podem ser eliminados silenciosamente. Correções exigem estorno auditável.
                </span>
              </div>

              {filteredLosses.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#D5D1C5] bg-[#F6F5F0]/50 px-4 py-8 text-center text-sm text-[#5B665F]">
                  Nenhuma perda registada para os filtros selecionados.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                        <th className="py-2 pr-3">Data</th>
                        <th className="px-3 py-2">Produto</th>
                        <th className="px-3 py-2">Lote</th>
                        <th className="px-3 py-2">Validade</th>
                        <th className="px-3 py-2">Motivo / Origem</th>
                        <th className="px-3 py-2 text-right">Quantidade perdida</th>
                        <th className="px-3 py-2 text-right">Custo estimado</th>
                        <th className="px-3 py-2">Estado</th>
                        {canManageLosses ? <th className="pl-3 py-2 text-right">Ação</th> : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2DFD5]">
                      {filteredLosses.map((loss) => {
                        const isReversed = loss.status === 'reversed';
                        return (
                          <tr
                            key={loss.id}
                            className={isReversed ? 'bg-[#F6F5F0]/60 text-[#5B665F]' : ''}
                          >
                            <td className="font-mono-num py-2.5 pr-3 text-xs whitespace-nowrap">
                              {loss.writeOffDate}
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="text-xs text-[#5B665F]">
                                {loss.categoryNameSnapshot ? `${loss.categoryNameSnapshot} · ` : ''}
                              </span>
                              <strong className={isReversed ? 'line-through' : 'text-[#1A241E]'}>
                                {loss.flavorNameSnapshot}
                              </strong>
                              {loss.notes ? (
                                <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-[#5B665F]" title={loss.notes}>
                                  {loss.notes}
                                </div>
                              ) : null}
                            </td>
                            <td className="font-mono-num px-3 py-2.5 text-xs">{loss.lotId}</td>
                            <td className="font-mono-num px-3 py-2.5 text-xs">{loss.expiryDate}</td>
                            <td className="px-3 py-2.5 text-xs">
                              <div className="font-semibold text-[#1A241E]">
                                {LOSS_REASON_LABELS[loss.reason] || loss.reason}
                              </div>
                              <div className="text-[11px] text-[#5B665F]">
                                {loss.source === 'auto_expiry' ? 'Baixa automática' : 'Registo manual'}
                              </div>
                            </td>
                            <td className="font-mono-num px-3 py-2.5 text-right font-semibold text-[#C53030]">
                              {loss.qtyLost} un.
                            </td>
                            <td className="font-mono-num px-3 py-2.5 text-right text-xs">
                              {formatEurOrMissing(loss.totalEstimatedLoss)}
                            </td>
                            <td className="px-3 py-2.5 text-xs">
                              {isReversed ? (
                                <div>
                                  <span className="font-semibold text-[#5B665F]">Estornada</span>
                                  {loss.reversalReason ? (
                                    <div
                                      className="max-w-[160px] truncate text-[10px] text-[#5B665F]"
                                      title={loss.reversalReason}
                                    >
                                      {loss.reversalReason}
                                    </div>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="font-semibold text-[#15803D]">Ativa</span>
                              )}
                            </td>
                            {canManageLosses ? (
                              <td className="pl-3 py-2.5 text-right">
                                {isReversed ? (
                                  <span className="text-[11px] text-[#8A948D]">—</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReversingLoss(loss);
                                      setReversalReason('');
                                      setReversalError(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-[#E2DFD5] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1A241E] hover:bg-[#EFECE4]"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    <span>Estornar</span>
                                  </button>
                                )}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </section>

      {/* Manual Loss Dialog */}
      <AnimatedDialog
        open={manualOpen}
        onClose={() => !manualSubmitting && setManualOpen(false)}
        ariaLabel="Registar Perda Manual"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSubmitManualLoss} className="space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#1A241E]">Registar Perda Manual</h3>
            <p className="mt-0.5 text-xs text-[#5B665F]">
              Exige permissão de gestão e motivo obrigatório. O registo ficará auditado no histórico de perdas.
            </p>
          </div>

          {activeSelectableLots.length === 0 ? (
            <div className="rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-3 text-xs text-[#5B665F]">
              Não existem lotes ativos com saldo disponível nesta unidade.
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="manual-loss-lot" className="block text-xs font-semibold text-[#1A241E]">
                  Lote afetado
                </label>
                <select
                  id="manual-loss-lot"
                  value={manualLotId}
                  onChange={(e) => setManualLotId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
                  required
                >
                  {activeSelectableLots.map((l) => {
                    const fl = flavorMap.get(l.flavorId);
                    const catName = fl ? catMap.get(fl.categoryId) || '' : '';
                    return (
                      <option key={l.id} value={l.id}>
                        {l.id} · {catName ? `${catName} - ` : ''}
                        {fl?.name || l.flavorId} · {l.qtyRemaining} un. (val. {l.expiryDate})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-loss-qty" className="block text-xs font-semibold text-[#1A241E]">
                    Quantidade perdida
                  </label>
                  <input
                    id="manual-loss-qty"
                    type="number"
                    min={1}
                    max={selectedManualLot?.qtyRemaining ?? undefined}
                    step={1}
                    value={manualQty}
                    onChange={(e) => setManualQty(e.target.value)}
                    className="font-mono-num mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                    required
                  />
                  {selectedManualLot ? (
                    <span className="mt-1 block text-[11px] text-[#5B665F]">
                      Disponível no lote: {selectedManualLot.qtyRemaining} un.
                    </span>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="manual-loss-reason" className="block text-xs font-semibold text-[#1A241E]">
                    Motivo da perda
                  </label>
                  <select
                    id="manual-loss-reason"
                    value={manualReason}
                    onChange={(e) => setManualReason(e.target.value as LossReason)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
                    required
                  >
                    {LOSS_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {LOSS_REASON_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="manual-loss-notes" className="block text-xs font-semibold text-[#1A241E]">
                  Justificação / observações (obrigatório)
                </label>
                <textarea
                  id="manual-loss-notes"
                  rows={3}
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="Ex.: garrafas partidas durante reposição da câmara fria..."
                  className="mt-1 w-full rounded-lg border border-[#E2DFD5] p-3 text-xs"
                  required
                />
              </div>
            </>
          )}

          {manualError ? (
            <div className="rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]">
              {manualError}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              disabled={manualSubmitting}
              className="rounded-lg border border-[#E2DFD5] bg-white px-4 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4]"
            >
              Cancelar
            </button>
            {activeSelectableLots.length > 0 ? (
              <button
                type="submit"
                disabled={manualSubmitting}
                className="rounded-lg bg-[#C53030] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9B2C2C] disabled:opacity-60"
              >
                {manualSubmitting ? 'A registar...' : 'Confirmar Perda'}
              </button>
            ) : null}
          </div>
        </form>
      </AnimatedDialog>

      {/* Auditable Reversal Dialog */}
      <AnimatedDialog
        open={Boolean(reversingLoss)}
        onClose={() => !reversalSubmitting && setReversingLoss(null)}
        ariaLabel="Estornar Registo de Perda"
        maxWidthClass="max-w-md"
      >
        {reversingLoss ? (
          <form onSubmit={handleSubmitReversal} className="space-y-4">
            <div>
              <h3 className="text-base font-bold text-[#1A241E]">Estornar Registo de Perda</h3>
              <p className="mt-1 text-xs text-[#5B665F]">
                O registo original de{' '}
                <strong>
                  {reversingLoss.qtyLost} un. ({reversingLoss.flavorNameSnapshot})
                </strong>{' '}
                no lote <span className="font-mono-num">{reversingLoss.lotId}</span> permanecerá no histórico como <strong>Estornada</strong>.
              </p>
              {reversingLoss.expiryDate < refDate ? (
                <p className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
                  Atenção: este lote já ultrapassou a data de validade ({reversingLoss.expiryDate}). O estorno não devolverá unidades vencidas ao estoque disponível para venda.
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="reversal-reason" className="block text-xs font-semibold text-[#1A241E]">
                Motivo do estorno (obrigatório)
              </label>
              <textarea
                id="reversal-reason"
                rows={3}
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder="Ex.: erro de contagem na conferência do lote..."
                className="mt-1 w-full rounded-lg border border-[#E2DFD5] p-3 text-xs"
                required
              />
            </div>

            {reversalError ? (
              <div className="rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]">
                {reversalError}
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReversingLoss(null)}
                disabled={reversalSubmitting}
                className="rounded-lg border border-[#E2DFD5] bg-white px-4 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={reversalSubmitting}
                className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
              >
                {reversalSubmitting ? 'A estornar...' : 'Confirmar Estorno'}
              </button>
            </div>
          </form>
        ) : null}
      </AnimatedDialog>
    </div>
  );
}
