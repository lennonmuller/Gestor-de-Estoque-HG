import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Minus, Plus } from 'lucide-react';
import { allocateFefo, getAvailableStockForFlavor, sortLotsFefo } from '../domain/fefo';
import type {
  AppSettings,
  DailySalesLog,
  JuiceLot,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
} from '../domain/types';

export function OutputsView({
  categories,
  flavors,
  stores,
  lots,
  salesLogs,
  settings,
  refDate,
  onSubmitDailySales,
  onCreateLoanOut,
}: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  lots: JuiceLot[];
  salesLogs: DailySalesLog[];
  settings: AppSettings;
  refDate: string;
  onSubmitDailySales: (payload: {
    saleDate: string;
    items: Array<{ flavorId: string; qtySold: number }>;
    notes: string;
  }) => Promise<void>;
  onCreateLoanOut: (payload: {
    partnerStoreId: string;
    flavorId: string;
    lotId: string;
    qty: number;
    loanDate: string;
    notes: string;
  }) => Promise<void>;
}) {
  const [section, setSection] = useState<'sales' | 'loan_out'>('sales');
  const activeCategories = categories.filter((c) => c.active);
  const partnerStores = stores.filter((s) => !s.isPrimary && s.active);

  // Section A: Daily Sales
  const [saleDate, setSaleDate] = useState<string>(refDate);
  const existingForDate = useMemo(() => {
    const map: Record<string, number> = {};
    for (const log of salesLogs) {
      if (log.saleDate === saleDate) {
        map[log.flavorId] = log.qtySold;
      }
    }
    return map;
  }, [salesLogs, saleDate]);

  const [draftSales, setDraftSales] = useState<Record<string, number>>({});
  const [salesNotes, setSalesNotes] = useState<string>('');
  const [salesSubmitting, setSalesSubmitting] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);
  const [salesSuccess, setSalesSuccess] = useState<string | null>(null);

  const handleDateChange = (nextDate: string) => {
    setSaleDate(nextDate);
    setDraftSales({});
    setSalesError(null);
    setSalesSuccess(null);
  };

  const getQtyValue = (flavorId: string): number => {
    if (draftSales[flavorId] !== undefined) return draftSales[flavorId];
    return existingForDate[flavorId] ?? 0;
  };

  const setQtyValue = (flavorId: string, val: number) => {
    setDraftSales((prev) => ({
      ...prev,
      [flavorId]: Math.max(0, Math.round(val)),
    }));
  };

  const handleSaveDailySales = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalesError(null);
    setSalesSuccess(null);

    const itemsToSubmit: Array<{ flavorId: string; qtySold: number }> = [];
    for (const fl of flavors.filter((f) => f.active)) {
      const nextQty = getQtyValue(fl.id);
      const oldQty = existingForDate[fl.id] ?? 0;
      const delta = nextQty - oldQty;
      if (delta === 0) continue;

      if (delta > 0) {
        const check = allocateFefo(lots, fl.id, delta, refDate);
        if (!check.valid) {
          setSalesError(`${fl.name}: ${check.error}`);
          return;
        }
      }
      itemsToSubmit.push({ flavorId: fl.id, qtySold: nextQty });
    }

    if (itemsToSubmit.length === 0) {
      setSalesError('Introduza pelo menos uma alteração de quantidade vendida.');
      return;
    }

    setSalesSubmitting(true);
    try {
      await onSubmitDailySales({
        saleDate,
        items: itemsToSubmit,
        notes: salesNotes,
      });
      setDraftSales({});
      setSalesNotes('');
      setSalesSuccess(
        `Vendas de ${saleDate} registadas com baixa automática FEFO e atualização das metas.`
      );
    } catch (err) {
      setSalesError((err as Error).message || 'Erro ao registar vendas.');
    } finally {
      setSalesSubmitting(false);
    }
  };

  // Section B: Outgoing Loan
  const [loanStoreId, setLoanStoreId] = useState<string>(partnerStores[0]?.id || '');
  const [loanCatId, setLoanCatId] = useState<string>(activeCategories[0]?.id || '');
  const loanFlavors = useMemo(
    () => flavors.filter((f) => f.active && f.categoryId === loanCatId),
    [flavors, loanCatId]
  );
  const [loanFlavorId, setLoanFlavorId] = useState<string>(loanFlavors[0]?.id || '');

  const availableLotsForFlavor = useMemo(
    () =>
      sortLotsFefo(
        lots.filter((l) => l.flavorId === loanFlavorId),
        refDate
      ),
    [lots, loanFlavorId, refDate]
  );
  const [selectedLotId, setSelectedLotId] = useState<string>('');
  const activeLot =
    availableLotsForFlavor.find((l) => l.id === selectedLotId) || availableLotsForFlavor[0];

  const [loanQty, setLoanQty] = useState<number>(4);
  const [loanDate, setLoanDate] = useState<string>(refDate);
  const [loanNotes, setLoanNotes] = useState<string>('');
  const [loanSubmitting, setLoanSubmitting] = useState(false);
  const [loanError, setLoanError] = useState<string | null>(null);
  const [loanSuccess, setLoanSuccess] = useState<string | null>(null);

  const handleLoanCatChange = (nextCat: string) => {
    setLoanCatId(nextCat);
    const first = flavors.find((f) => f.active && f.categoryId === nextCat);
    setLoanFlavorId(first ? first.id : '');
    setSelectedLotId('');
  };

  const handleLoanFlavorChange = (nextFl: string) => {
    setLoanFlavorId(nextFl);
    setSelectedLotId('');
  };

  const handleCreateLoanOut = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoanError(null);
    setLoanSuccess(null);

    if (!loanStoreId || !loanFlavorId || !activeLot) {
      setLoanError('Selecione loja de destino, sabor e um lote disponível.');
      return;
    }
    if (!Number.isInteger(loanQty) || loanQty <= 0) {
      setLoanError('A quantidade emprestada deve ser positiva.');
      return;
    }
    if (loanQty > activeLot.qtyRemaining) {
      setLoanError(
        `Quantidade excede o disponível no lote ${activeLot.id} (${activeLot.qtyRemaining} un.).`
      );
      return;
    }

    setLoanSubmitting(true);
    try {
      await onCreateLoanOut({
        partnerStoreId: loanStoreId,
        flavorId: loanFlavorId,
        lotId: activeLot.id,
        qty: loanQty,
        loanDate,
        notes: loanNotes,
      });
      setLoanNotes('');
      setLoanSuccess('Transferência/Empréstimo registado. Estoque atualizado imediatamente.');
    } catch (err) {
      setLoanError((err as Error).message || 'Erro ao registar transferência.');
    } finally {
      setLoanSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#E2DFD5] bg-white p-1">
          <button
            type="button"
            onClick={() => setSection('sales')}
            className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              section === 'sales'
                ? 'bg-[#1E4D3B] text-white'
                : 'text-[#5B665F] hover:text-[#1A241E]'
            }`}
          >
            A. Vendas Diárias (FEFO)
          </button>
          <button
            type="button"
            onClick={() => setSection('loan_out')}
            className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              section === 'loan_out'
                ? 'bg-[#1E4D3B] text-white'
                : 'text-[#5B665F] hover:text-[#1A241E]'
            }`}
          >
            B. Empréstimos / Transferências
          </button>
        </div>
      </div>

      {section === 'sales' ? (
        <form
          onSubmit={handleSaveDailySales}
          className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-5"
        >
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DFD5] pb-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#1A241E]">
                Registo Rápido de Vendas Diárias
              </h2>
              <p className="text-xs text-[#5B665F]">
                Baixa automática pelos lotes com validade mais próxima (FEFO) · Turnos{' '}
                {settings.shiftSplitDayPct}% / {settings.shiftSplitNightPct}%
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="sales-date" className="block text-xs font-semibold text-[#5B665F]">
                Data do Registo
              </label>
              <input
                id="sales-date"
                type="date"
                value={saleDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="font-mono-num h-10 rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>
          </div>

          {salesError ? (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#991B1B]"
            >
              {salesError}
            </div>
          ) : null}
          {salesSuccess ? (
            <div
              role="status"
              className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#166534]"
            >
              {salesSuccess}
            </div>
          ) : null}

          <div className="space-y-5">
            {activeCategories.map((cat) => {
              const catFlavors = flavors.filter((f) => f.active && f.categoryId === cat.id);
              if (catFlavors.length === 0) return null;
              return (
                <div key={cat.id} className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E4D3B]">
                    {cat.name}
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {catFlavors.map((fl) => {
                      const avail = getAvailableStockForFlavor(lots, fl.id, refDate);
                      const val = getQtyValue(fl.id);
                      const oldVal = existingForDate[fl.id] ?? 0;
                      const nextFefo = sortLotsFefo(
                        lots.filter((l) => l.flavorId === fl.id),
                        refDate
                      )[0];
                      const maxAllowed = avail + oldVal;
                      const overLimit = val > maxAllowed;

                      return (
                        <div
                          key={fl.id}
                          className={`rounded-lg border p-3.5 ${
                            overLimit
                              ? 'border-[#C53030] bg-[#FEF2F2]'
                              : 'border-[#E2DFD5] bg-[#F6F5F0]/50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-sm text-[#1A241E]">
                                {fl.name}
                              </div>
                              <div className="text-xs text-[#5B665F]">
                                Disponível:{' '}
                                <span className="font-mono-num font-semibold text-[#1A241E]">
                                  {avail} un.
                                </span>
                                {nextFefo ? ` · FEFO: ${nextFefo.expiryDate.slice(5)}` : ''}
                              </div>
                            </div>
                            {oldVal > 0 ? (
                              <span className="font-mono-num text-[11px] text-[#1E4D3B]">
                                Atual: {oldVal}
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-3 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setQtyValue(fl.id, val - 1)}
                              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E2DFD5] bg-white hover:bg-[#EFECE4]"
                              aria-label={`Diminuir venda de ${fl.name}`}
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              aria-label={`Quantidade vendida de ${fl.name}`}
                              value={val}
                              onChange={(e) =>
                                setQtyValue(fl.id, parseInt(e.target.value || '0', 10))
                              }
                              className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-2 text-center text-sm font-semibold"
                            />
                            <button
                              type="button"
                              onClick={() => setQtyValue(fl.id, val + 1)}
                              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E2DFD5] bg-white hover:bg-[#EFECE4]"
                              aria-label={`Aumentar venda de ${fl.name}`}
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                          {overLimit ? (
                            <p className="mt-1.5 text-[11px] font-medium text-[#C53030]">
                              Excede o estoque disponível ({maxAllowed} un.).
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 border-t border-[#E2DFD5] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="text"
              placeholder="Observação opcional do fecho diário..."
              value={salesNotes}
              onChange={(e) => setSalesNotes(e.target.value)}
              className="h-10 flex-1 rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
            <button
              type="submit"
              disabled={salesSubmitting}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {salesSubmitting
                  ? 'A processar FEFO...'
                  : Object.keys(existingForDate).length > 0
                    ? 'Guardar / Corrigir Relatório Diário'
                    : 'Confirmar Vendas Diárias'}
              </span>
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleCreateLoanOut}
          className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4"
        >
          <div className="border-b border-[#E2DFD5] pb-4">
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Empréstimo / Transferência para Outra Loja
            </h2>
            <p className="text-xs text-[#5B665F]">
              Reduz imediatamente o estoque de Bairro Azul e cria registo pendente de devolução
            </p>
          </div>

          {loanError ? (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#991B1B]"
            >
              {loanError}
            </div>
          ) : null}
          {loanSuccess ? (
            <div
              role="status"
              className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#166534]"
            >
              {loanSuccess}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="loan-dest" className="block text-xs font-semibold text-[#5B665F]">
                Loja de Destino
              </label>
              <select
                id="loan-dest"
                value={loanStoreId}
                onChange={(e) => setLoanStoreId(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              >
                {partnerStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="loan-cat" className="block text-xs font-semibold text-[#5B665F]">
                Categoria
              </label>
              <select
                id="loan-cat"
                value={loanCatId}
                onChange={(e) => handleLoanCatChange(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              >
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="loan-flavor" className="block text-xs font-semibold text-[#5B665F]">
                Sabor
              </label>
              <select
                id="loan-flavor"
                value={loanFlavorId}
                onChange={(e) => handleLoanFlavorChange(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              >
                {loanFlavors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="loan-lot" className="block text-xs font-semibold text-[#5B665F]">
                Lote Disponível (apenas lotes válidos)
              </label>
              <select
                id="loan-lot"
                value={activeLot?.id || ''}
                onChange={(e) => setSelectedLotId(e.target.value)}
                className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              >
                {availableLotsForFlavor.length === 0 ? (
                  <option value="">Sem lotes válidos disponíveis</option>
                ) : (
                  availableLotsForFlavor.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.id} · Validade {l.expiryDate} · {l.qtyRemaining} un. disponíveis
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="loan-qty" className="block text-xs font-semibold text-[#5B665F]">
                Quantidade Emprestada
              </label>
              <input
                id="loan-qty"
                type="number"
                min={1}
                max={activeLot?.qtyRemaining || 1}
                value={loanQty}
                onChange={(e) => setLoanQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="loan-date" className="block text-xs font-semibold text-[#5B665F]">
                Data da Transferência
              </label>
              <input
                id="loan-date"
                type="date"
                value={loanDate}
                onChange={(e) => setLoanDate(e.target.value)}
                className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="loan-notes" className="block text-xs font-semibold text-[#5B665F]">
                Observações
              </label>
              <input
                id="loan-notes"
                type="text"
                placeholder="Ex.: Transferência de lote próximo da validade"
                value={loanNotes}
                onChange={(e) => setLoanNotes(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={loanSubmitting || !activeLot}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-50"
            >
              <ArrowRightLeft className="h-4 w-4" />
              <span>
                {loanSubmitting ? 'A transferir...' : 'Confirmar Transferência de Lote'}
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
