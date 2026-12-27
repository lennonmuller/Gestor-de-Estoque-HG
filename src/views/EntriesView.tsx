import React, { useMemo, useState } from 'react';
import { Minus, Plus, PackagePlus } from 'lucide-react';
import { SegmentedTabs } from '../components/Motion';
import { addDaysIso } from '../domain/fefo';
import type {
  JuiceLot,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
} from '../domain/types';

export function EntriesView({
  categories,
  flavors,
  stores,
  lots,
  refDate,
  onAddPurchase,
  onAddLoanIn,
}: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  stores: StoreUnit[];
  lots: JuiceLot[];
  refDate: string;
  onAddPurchase: (payload: {
    flavorId: string;
    qty: number;
    expiryDate: string;
    entryDate: string;
    totalCost: number | null;
    notes: string;
  }) => Promise<void>;
  onAddLoanIn: (payload: {
    partnerStoreId: string;
    flavorId: string;
    qty: number;
    expiryDate: string;
    entryDate: string;
    notes: string;
  }) => Promise<void>;
}) {
  const [tab, setTab] = useState<'purchase' | 'loan_in'>('purchase');
  const activeCategories = categories.filter((c) => c.active);
  const partnerStores = stores.filter((s) => !s.isPrimary && s.active);

  const [categoryId, setCategoryId] = useState<string>(activeCategories[0]?.id || '');
  const filteredFlavors = useMemo(
    () => flavors.filter((f) => f.active && f.categoryId === categoryId),
    [flavors, categoryId]
  );
  const [flavorId, setFlavorId] = useState<string>(filteredFlavors[0]?.id || '');

  const [qty, setQty] = useState<number>(12);
  const [entryDate, setEntryDate] = useState<string>(refDate);
  const [expiryDate, setExpiryDate] = useState<string>(addDaysIso(refDate, 7));
  const [totalCost, setTotalCost] = useState<string>('');
  const [partnerStoreId, setPartnerStoreId] = useState<string>(partnerStores[0]?.id || '');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleCategoryChange = (nextCatId: string) => {
    setCategoryId(nextCatId);
    const first = flavors.find((f) => f.active && f.categoryId === nextCatId);
    setFlavorId(first ? first.id : '');
  };

  const unitCostPreview = useMemo(() => {
    const c = Number(totalCost);
    if (!totalCost || !Number.isFinite(c) || c <= 0 || qty <= 0) return null;
    return (c / qty).toFixed(2);
  }, [totalCost, qty]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!flavorId) {
      setError('Selecione a categoria e o sabor.');
      return;
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      setError('A quantidade deve ser superior a zero.');
      return;
    }
    if (!expiryDate || !entryDate) {
      setError('Preencha a data de entrada e a data de validade.');
      return;
    }

    setSubmitting(true);
    try {
      if (tab === 'purchase') {
        const parsedCost = totalCost.trim() ? Number(totalCost) : null;
        await onAddPurchase({
          flavorId,
          qty,
          expiryDate,
          entryDate,
          totalCost: parsedCost,
          notes,
        });
        setSuccessMsg('Lote de compra registado e estoque atualizado.');
      } else {
        if (!partnerStoreId) {
          setError('Selecione a loja de origem.');
          setSubmitting(false);
          return;
        }
        await onAddLoanIn({
          partnerStoreId,
          flavorId,
          qty,
          expiryDate,
          entryDate,
          notes,
        });
        setSuccessMsg('Empréstimo recebido registado no estoque e na conta de devoluções.');
      }
      setNotes('');
      setTotalCost('');
    } catch (err) {
      setError((err as Error).message || 'Erro ao registar entrada.');
    } finally {
      setSubmitting(false);
    }
  };

  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const storeMap = new Map(stores.map((s) => [s.id, s.name]));

  const recentLots = lots.slice(0, 12);

  return (
    <div className="space-y-6">
      {/* Entry Form Card */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD5] pb-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Registar Novo Lote de Entrada
            </h2>
            <p className="text-xs text-[#5B665F]">
              Compras e empréstimos recebidos atualizam o mesmo estoque geral mantendo a origem rastreável
            </p>
          </div>
          <SegmentedTabs
            ariaLabel="Tipo de entrada"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setError(null);
            }}
            options={[
              { id: 'purchase', label: 'A. Compra' },
              { id: 'loan_in', label: 'B. Empréstimo Recebido' },
            ]}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#991B1B]"
            >
              {error}
            </div>
          ) : null}
          {successMsg ? (
            <div
              role="status"
              className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#166534]"
            >
              {successMsg}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tab === 'loan_in' ? (
              <div className="space-y-1.5">
                <label htmlFor="entry-store" className="block text-xs font-semibold text-[#5B665F]">
                  Loja de Origem
                </label>
                <select
                  id="entry-store"
                  value={partnerStoreId}
                  onChange={(e) => setPartnerStoreId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
                >
                  {partnerStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="entry-cat" className="block text-xs font-semibold text-[#5B665F]">
                Categoria do Produto
              </label>
              <select
                id="entry-cat"
                value={categoryId}
                onChange={(e) => handleCategoryChange(e.target.value)}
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
              <label htmlFor="entry-flavor" className="block text-xs font-semibold text-[#5B665F]">
                Sabor
              </label>
              <select
                id="entry-flavor"
                value={flavorId}
                onChange={(e) => setFlavorId(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
              >
                {filteredFlavors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="entry-qty" className="block text-xs font-semibold text-[#5B665F]">
                Quantidade Recebida
              </label>
              <div className="flex h-10 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] hover:bg-[#EFECE4]"
                  aria-label="Diminuir quantidade"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  id="entry-qty"
                  type="number"
                  min={1}
                  value={qty}
                  onChange={(e) => setQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                  className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-center text-sm font-semibold"
                />
                <button
                  type="button"
                  onClick={() => setQty((q) => q + 1)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] hover:bg-[#EFECE4]"
                  aria-label="Aumentar quantidade"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="entry-date" className="block text-xs font-semibold text-[#5B665F]">
                {tab === 'purchase' ? 'Data da Compra' : 'Data de Recebimento'}
              </label>
              <input
                id="entry-date"
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="entry-expiry" className="block text-xs font-semibold text-[#5B665F]">
                Data de Validade
              </label>
              <input
                id="entry-expiry"
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>

            {tab === 'purchase' ? (
              <div className="space-y-1.5">
                <label htmlFor="entry-cost" className="block text-xs font-semibold text-[#5B665F]">
                  Valor Total Gasto (€ · Opcional)
                </label>
                <input
                  id="entry-cost"
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Ex.: 48.00"
                  value={totalCost}
                  onChange={(e) => setTotalCost(e.target.value)}
                  className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                />
                {unitCostPreview ? (
                  <div className="font-mono-num text-[11px] text-[#1E4D3B]">
                    Custo unitário calculado: €{unitCostPreview}/un.
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="entry-notes" className="block text-xs font-semibold text-[#5B665F]">
              Observações (Opcional)
            </label>
            <input
              id="entry-notes"
              type="text"
              placeholder="Ex.: Lote entregue no turno da manhã"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="pressable inline-flex items-center gap-2 rounded-lg bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-50"
            >
              <PackagePlus className="h-4 w-4" />
              <span>
                {submitting
                  ? 'A registar...'
                  : tab === 'purchase'
                    ? 'Confirmar Compra de Lote'
                    : 'Confirmar Empréstimo Recebido'}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Active & Recent Batches Table */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <h2 className="mb-4 font-display text-base font-bold text-[#1A241E]">
          Lotes Registados (Ordenados por Validade FEFO)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                <th className="py-2 pr-3">Lote</th>
                <th className="px-3 py-2">Produto</th>
                <th className="px-3 py-2">Origem</th>
                <th className="px-3 py-2 text-right">Inicial</th>
                <th className="px-3 py-2 text-right">Atual</th>
                <th className="px-3 py-2">Validade</th>
                <th className="px-3 py-2">Estado</th>
                <th className="pl-3 py-2 text-right">Custo Unit.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DFD5]">
              {recentLots.map((lot) => {
                const fl = flavorMap.get(lot.flavorId);
                const catName = fl ? catMap.get(fl.categoryId) || '' : '';
                const isClosedExpired = lot.status === 'expired_closed';
                const expired = isClosedExpired || (lot.expiryDate < refDate && lot.qtyRemaining > 0);
                const statusBadge = isClosedExpired
                  ? { label: `Vencido e Encerrado${lot.qtyExpiredWrittenOff ? ` (${lot.qtyExpiredWrittenOff})` : ''}`, cls: 'bg-[#FEF2F2] text-[#991B1B]' }
                  : lot.status === 'depleted' || lot.qtyRemaining === 0
                    ? { label: 'Esgotado', cls: 'bg-[#F6F5F0] text-[#5B665F]' }
                    : expired
                      ? { label: 'Vencido (pendente)', cls: 'bg-[#FEF2F2] text-[#C53030]' }
                      : { label: 'Ativo', cls: 'bg-[#F0FDF4] text-[#15803D]' };
                const originLabel =
                  lot.originType === 'purchase'
                    ? 'Compra Direta'
                    : lot.originType === 'loan_in'
                      ? `Empréstimo de ${storeMap.get(lot.originStoreId || '') || 'Loja'}`
                      : lot.originType === 'transfer_in'
                        ? `Transferência de ${storeMap.get(lot.originStoreId || '') || 'Loja'}`
                        : `Devolução de ${storeMap.get(lot.originStoreId || '') || 'Loja'}`;

                return (
                  <tr key={lot.id} className="hover:bg-[#F6F5F0]/60">
                    <td className="font-mono-num py-2.5 pr-3 text-xs font-medium">
                      {lot.id}
                      {lot.isDemo ? (
                        <span className="ml-1.5 text-[10px] text-[#5B665F]">(Demo)</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium">{fl?.name || lot.flavorId}</span>
                      <span className="ml-1.5 text-xs text-[#5B665F]">· {catName}</span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-[#5B665F]">{originLabel}</td>
                    <td className="font-mono-num px-3 py-2.5 text-right">{lot.qtyInitial}</td>
                    <td className="font-mono-num px-3 py-2.5 text-right font-semibold">
                      {lot.qtyRemaining}
                    </td>
                    <td className="font-mono-num px-3 py-2.5 text-xs">
                      <span className={expired ? 'font-semibold text-[#C53030]' : ''}>
                        {lot.expiryDate}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${statusBadge.cls}`}>
                        {statusBadge.label}
                      </span>
                    </td>
                    <td className="font-mono-num pl-3 py-2.5 text-right text-xs">
                      {lot.unitCost !== null ? `€${lot.unitCost.toFixed(2)}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
