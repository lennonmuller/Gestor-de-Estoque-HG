import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { addDaysIso, isLotExpired } from '../domain/fefo';
import { computeFinancialMetrics, computeWasteMetrics } from '../domain/reports';
import type {
  AppSettings,
  DailySalesLog,
  JuiceLot,
  LoanRecord,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
  StoreUnit,
} from '../domain/types';
import { downloadCsvFile, downloadPdfReport } from '../utils/pdfExport';

type ReportTab = 'stock' | 'sales' | 'loans' | 'targets' | 'financial';

export function ReportsView({
  categories,
  flavors,
  stores,
  lots,
  loans,
  salesLogs,
  operations,
  targets,
  settings,
  refDate,
}: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  salesLogs: DailySalesLog[];
  operations: OperationRecord[];
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
}) {
  const [tab, setTab] = useState<ReportTab>('stock');
  const [startDate, setStartDate] = useState<string>(addDaysIso(refDate, -30));
  const [endDate, setEndDate] = useState<string>(refDate);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [flavorFilter, setFlavorFilter] = useState<string>('all');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [opTypeFilter, setOpTypeFilter] = useState<string>('all');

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
          (storeFilter === 'all' || (l.originStoreId || 'bairro-azul') === storeFilter) &&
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

  const waste = useMemo(
    () =>
      computeWasteMetrics({
        categories,
        flavors,
        lots: filteredLots,
        loans: filteredLoans,
        targets,
        settings,
        refDate,
      }),
    [categories, flavors, filteredLots, filteredLoans, targets, settings, refDate]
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

    const baseName = `sumos-bairro-azul-${tab}-${refDate}`;
    if (format === 'csv') {
      downloadCsvFile(`${baseName}.csv`, headers, rows);
    } else {
      downloadPdfReport({
        filename: `${baseName}.pdf`,
        title,
        subtitle: `Período: ${startDate} a ${endDate} · Operações no período: ${operations.length}`,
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
          <div className="inline-flex flex-wrap rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-1">
            {(
              [
                ['stock', 'Estoque'],
                ['sales', 'Vendas'],
                ['loans', 'Empréstimos'],
                ['targets', 'Metas e Desperdício'],
                ['financial', 'Financeiro'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  tab === id
                    ? 'bg-[#1E4D3B] text-white'
                    : 'text-[#5B665F] hover:text-[#1A241E]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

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
        </div>
      </section>

      {/* Report Data Content */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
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
      </section>
    </div>
  );
}
