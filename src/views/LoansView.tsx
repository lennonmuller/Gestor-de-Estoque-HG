import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, X } from 'lucide-react';
import { addDaysIso, sortLotsFefo } from '../domain/fefo';
import type {
  JuiceLot,
  LoanRecord,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
} from '../domain/types';

export function LoansView({
  loans,
  stores,
  categories,
  flavors,
  lots,
  refDate,
  onRegisterReturn,
}: {
  loans: LoanRecord[];
  stores: StoreUnit[];
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  refDate: string;
  onRegisterReturn: (payload: {
    loanId: string;
    qtyReturned: number;
    returnDate: string;
    expiryDate?: string;
    lotId?: string;
    notes: string;
  }) => Promise<void>;
}) {
  const [activeLoan, setActiveLoan] = useState<LoanRecord | null>(null);
  const [returnQty, setReturnQty] = useState<number>(1);
  const [returnDate, setReturnDate] = useState<string>(refDate);
  const [returnExpiry, setReturnExpiry] = useState<string>(addDaysIso(refDate, 7));
  const [selectedLotId, setSelectedLotId] = useState<string>('');
  const [returnNotes, setReturnNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const storeMap = new Map(stores.map((s) => [s.id, s.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const owedByUs = loans.filter((l) => l.direction === 'owed_by_us');
  const owedToUs = loans.filter((l) => l.direction === 'owed_to_us');

  const pendingByUs = owedByUs.reduce((s, l) => s + Math.max(0, l.qtyTotal - l.qtyReturned), 0);
  const pendingToUs = owedToUs.reduce((s, l) => s + Math.max(0, l.qtyTotal - l.qtyReturned), 0);

  const availableLotsForModal = useMemo(() => {
    if (!activeLoan || activeLoan.direction !== 'owed_by_us') return [];
    return sortLotsFefo(
      lots.filter((l) => l.flavorId === activeLoan.flavorId),
      refDate
    );
  }, [activeLoan, lots, refDate]);

  const selectedLotObj = availableLotsForModal.find((l) => l.id === selectedLotId) || null;

  const openModalForLoan = (loan: LoanRecord) => {
    const pending = Math.max(1, loan.qtyTotal - loan.qtyReturned);
    setActiveLoan(loan);
    setReturnDate(refDate);
    setReturnExpiry(addDaysIso(refDate, 7));
    if (loan.direction === 'owed_by_us') {
      const avail = sortLotsFefo(
        lots.filter((l) => l.flavorId === loan.flavorId),
        refDate
      );
      const firstLot = avail[0];
      setSelectedLotId(firstLot?.id || '');
      setReturnQty(firstLot ? Math.min(pending, firstLot.qtyRemaining) : pending);
    } else {
      setSelectedLotId('');
      setReturnQty(pending);
    }
    setReturnNotes('');
    setError(null);
  };

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLoan) return;
    setError(null);

    const pending = activeLoan.qtyTotal - activeLoan.qtyReturned;
    if (!Number.isInteger(returnQty) || returnQty <= 0 || returnQty > pending) {
      setError(`A quantidade devolvida deve estar entre 1 e ${pending} un.`);
      return;
    }
    if (activeLoan.direction === 'owed_by_us') {
      if (!selectedLotObj) {
        setError('Selecione um lote válido disponível para enviar na devolução.');
        return;
      }
      if (returnQty > selectedLotObj.qtyRemaining) {
        setError(
          `Quantidade excede o disponível no lote ${selectedLotObj.id} (${selectedLotObj.qtyRemaining} un.).`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      await onRegisterReturn({
        loanId: activeLoan.id,
        qtyReturned: returnQty,
        returnDate,
        expiryDate: activeLoan.direction === 'owed_to_us' ? returnExpiry : undefined,
        lotId: activeLoan.direction === 'owed_by_us' ? selectedLotId : undefined,
        notes: returnNotes,
      });
      setActiveLoan(null);
      setSuccessMsg('Devolução registada. Saldos e estoque atualizados com rastreabilidade.');
    } catch (err) {
      setError((err as Error).message || 'Erro ao registar devolução.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderLoanTable = (list: LoanRecord[], direction: 'owed_by_us' | 'owed_to_us') => {
    if (list.length === 0) {
      return (
        <p className="py-6 text-sm text-[#5B665F]">
          {direction === 'owed_by_us'
            ? 'Sem empréstimos recebidos de outras unidades.'
            : 'Sem empréstimos enviados a outras unidades.'}
        </p>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
              <th className="py-2 pr-3">Loja Parceira</th>
              <th className="px-3 py-2">Produto</th>
              <th className="px-3 py-2">Data / Validade</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2 text-right">Devolvido</th>
              <th className="px-3 py-2 text-right">Pendente</th>
              <th className="px-3 py-2">Estado</th>
              <th className="pl-3 py-2 text-right">Ação</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2DFD5]">
            {list.map((ln) => {
              const fl = flavorMap.get(ln.flavorId);
              const cat = fl ? catMap.get(fl.categoryId) || '' : '';
              const pending = Math.max(0, ln.qtyTotal - ln.qtyReturned);
              return (
                <tr key={ln.id} className="hover:bg-[#F6F5F0]/60">
                  <td className="py-3 pr-3 font-medium">
                    {storeMap.get(ln.partnerStoreId) || ln.partnerStoreId}
                    {ln.isDemo ? (
                      <span className="ml-1.5 text-[10px] text-[#5B665F]">(Demo)</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <span className="font-semibold">{fl?.name || ln.flavorId}</span>
                    <span className="ml-1.5 text-xs text-[#5B665F]">· {cat}</span>
                  </td>
                  <td className="font-mono-num px-3 py-3 text-xs text-[#5B665F]">
                    {ln.loanDate} · Val. {ln.expiryDate}
                  </td>
                  <td className="font-mono-num px-3 py-3 text-right">{ln.qtyTotal}</td>
                  <td className="font-mono-num px-3 py-3 text-right">{ln.qtyReturned}</td>
                  <td className="font-mono-num px-3 py-3 text-right font-bold">
                    {pending}
                  </td>
                  <td className="px-3 py-3 text-xs">
                    <span
                      className={`inline-block rounded px-2 py-0.5 font-semibold whitespace-nowrap ${
                        ln.status === 'settled'
                          ? 'bg-[#F0FDF4] text-[#15803D]'
                          : ln.status === 'partial'
                            ? 'bg-[#FFF7ED] text-[#D97706]'
                            : 'bg-[#FEFCE8] text-[#854D0E]'
                      }`}
                    >
                      {ln.status === 'settled'
                        ? 'Liquidado'
                        : ln.status === 'partial'
                          ? 'Parcial'
                          : 'Em aberto'}
                    </span>
                  </td>
                  <td className="pl-3 py-3 text-right">
                    {pending > 0 ? (
                      <button
                        type="button"
                        onClick={() => openModalForLoan(ln)}
                        className="rounded-lg border border-[#1E4D3B] px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#EAF2EE] whitespace-nowrap"
                      >
                        Registar Devolução
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Concluído
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {successMsg ? (
        <div
          role="status"
          className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-sm font-medium text-[#166534]"
        >
          {successMsg}
        </div>
      ) : null}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#5B665F]">
              A. O que a loja Bairro Azul deve
            </span>
            <ArrowUpRight className="h-4 w-4 text-[#D97706]" />
          </div>
          <div className="tabular-nums mt-1 font-display text-2xl font-semibold text-[#1A241E]">
            {pendingByUs} un. pendentes
          </div>
          <p className="mt-1 text-xs text-[#5B665F]">
            Produtos recebidos temporariamente de outras lojas Honest Greens
          </p>
        </div>

        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#5B665F]">
              B. O que devem à loja Bairro Azul
            </span>
            <ArrowDownLeft className="h-4 w-4 text-[#1E4D3B]" />
          </div>
          <div className="tabular-nums mt-1 font-display text-2xl font-semibold text-[#1E4D3B]">
            {pendingToUs} un. a receber
          </div>
          <p className="mt-1 text-xs text-[#5B665F]">
            Produtos transferidos para outras unidades em Lisboa
          </p>
        </div>
      </div>

      {/* Section A Table */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <h2 className="mb-3 font-display text-base font-bold text-[#1A241E]">
          A. Empréstimos Recebidos (Devemos Devolver)
        </h2>
        {renderLoanTable(owedByUs, 'owed_by_us')}
      </section>

      {/* Section B Table */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <h2 className="mb-3 font-display text-base font-bold text-[#1A241E]">
          B. Empréstimos Enviados (Devem-nos Devolver)
        </h2>
        {renderLoanTable(owedToUs, 'owed_to_us')}
      </section>

      {/* Return Modal */}
      {activeLoan ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Registar Devolução de Empréstimo"
            className="w-full max-w-md rounded-xl border border-[#E2DFD5] bg-white p-5 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#1A241E]">
                {activeLoan.direction === 'owed_to_us'
                  ? 'Registar Devolução Recebida'
                  : 'Registar Devolução Enviada'}
              </h3>
              <button
                type="button"
                onClick={() => setActiveLoan(null)}
                className="rounded-lg p-1 text-[#5B665F] hover:bg-[#EFECE4]"
                aria-label="Fechar janela"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmReturn} className="space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                >
                  {error}
                </div>
              ) : null}

              <div className="rounded-lg bg-[#F6F5F0] p-3 text-xs space-y-1">
                <div>
                  <strong>Loja:</strong>{' '}
                  {storeMap.get(activeLoan.partnerStoreId) || activeLoan.partnerStoreId}
                </div>
                <div>
                  <strong>Produto:</strong>{' '}
                  {flavorMap.get(activeLoan.flavorId)?.name || activeLoan.flavorId}
                </div>
                <div>
                  <strong>Saldo Pendente:</strong>{' '}
                  <span className="font-mono-num font-bold">
                    {activeLoan.qtyTotal - activeLoan.qtyReturned} un.
                  </span>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="ret-qty" className="block text-xs font-semibold text-[#5B665F]">
                    Quantidade Devolvida
                  </label>
                  <input
                    id="ret-qty"
                    type="number"
                    min={1}
                    max={activeLoan.qtyTotal - activeLoan.qtyReturned}
                    value={returnQty}
                    onChange={(e) => setReturnQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                    className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm font-semibold"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="ret-date" className="block text-xs font-semibold text-[#5B665F]">
                    Data da Devolução
                  </label>
                  <input
                    id="ret-date"
                    type="date"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                  />
                </div>
              </div>

              {activeLoan.direction === 'owed_to_us' ? (
                <div className="space-y-1">
                  <label htmlFor="ret-exp" className="block text-xs font-semibold text-[#5B665F]">
                    Validade dos Produtos Recebidos (Novo Lote)
                  </label>
                  <input
                    id="ret-exp"
                    type="date"
                    value={returnExpiry}
                    onChange={(e) => setReturnExpiry(e.target.value)}
                    className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label htmlFor="ret-lot" className="block text-xs font-semibold text-[#5B665F]">
                    Lote Utilizado para Devolução
                  </label>
                  <select
                    id="ret-lot"
                    value={selectedLotId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedLotId(nextId);
                      const chosen = availableLotsForModal.find((l) => l.id === nextId);
                      if (chosen && returnQty > chosen.qtyRemaining) {
                        setReturnQty(chosen.qtyRemaining);
                      }
                    }}
                    className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
                  >
                    {availableLotsForModal.length === 0 ? (
                      <option value="">Sem lotes válidos disponíveis</option>
                    ) : (
                      availableLotsForModal.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.id} · Val. {l.expiryDate} · {l.qtyRemaining} un.
                        </option>
                      ))
                    )}
                  </select>
                  {selectedLotObj ? (
                    <p className="text-[11px] text-[#5B665F]">
                      Disponível no lote selecionado: <span className="font-mono-num font-semibold">{selectedLotObj.qtyRemaining} un.</span>
                    </p>
                  ) : null}
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="ret-notes" className="block text-xs font-semibold text-[#5B665F]">
                  Observações
                </label>
                <input
                  id="ret-notes"
                  type="text"
                  placeholder="Opcional"
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveLoan(null)}
                  className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#F6F5F0]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] disabled:opacity-50"
                >
                  {submitting ? 'A guardar...' : 'Confirmar Devolução'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
