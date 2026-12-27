import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  PackageCheck,
  Plus,
  Send,
  X,
} from 'lucide-react';
import { AnimatedDialog } from '../components/Motion';
import { addDaysIso, sortLotsFefo } from '../domain/fefo';
import type {
  InterStoreTransfer,
  JuiceLot,
  LoanRecord,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
  TransferStatus,
} from '../domain/types';

const TRANSFER_STATUS_META: Record<TransferStatus, { label: string; cls: string }> = {
  pending: { label: 'Pendente', cls: 'bg-[#F6F5F0] text-[#5B665F] border-[#E2DFD5]' },
  awaiting_confirmation: {
    label: 'Aguardando confirmação',
    cls: 'bg-[#FEFCE8] text-[#854D0E] border-[#FDE047]',
  },
  in_transit: { label: 'Em trânsito', cls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]' },
  received: { label: 'Recebida', cls: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]' },
  partially_received: {
    label: 'Parcialmente recebida',
    cls: 'bg-[#FFF7ED] text-[#9A3412] border-[#FDBA74]',
  },
  rejected: { label: 'Recusada', cls: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' },
  cancelled: { label: 'Cancelada', cls: 'bg-[#F6F5F0] text-[#5B665F] border-[#E2DFD5]' },
};

export function LoansView({
  storeName,
  activeTenantId,
  transfers,
  loans,
  stores,
  categories,
  flavors,
  lots,
  refDate,
  canMutate = true,
  onCreateTransfer,
  onSendTransfer,
  onReceiveTransfer,
  onCloseTransfer,
  onRegisterReturn,
}: {
  storeName: string;
  activeTenantId: string;
  transfers: InterStoreTransfer[];
  loans: LoanRecord[];
  stores: StoreUnit[];
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  refDate: string;
  canMutate?: boolean;
  onCreateTransfer: (payload: {
    destinationTenantId: string;
    sourceLotId: string;
    qty: number;
    reason?: string;
    notes?: string;
    sendNow?: boolean;
  }) => Promise<void>;
  onSendTransfer: (transferId: string) => Promise<void>;
  onReceiveTransfer: (
    transferId: string,
    payload: { qtyReceived: number; notes?: string }
  ) => Promise<void>;
  onCloseTransfer: (
    transferId: string,
    payload: { action: 'cancel' | 'reject'; notes?: string }
  ) => Promise<void>;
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

  // Transfer creation dialog
  const [showNewTransfer, setShowNewTransfer] = useState(false);
  const otherStores = useMemo(
    () => stores.filter((s) => s.id !== activeTenantId && s.active),
    [stores, activeTenantId]
  );
  const validLots = useMemo(() => sortLotsFefo(lots, refDate), [lots, refDate]);
  const [trDestId, setTrDestId] = useState(otherStores[0]?.id || '');
  const [trLotId, setTrLotId] = useState(validLots[0]?.id || '');
  const [trQty, setTrQty] = useState(4);
  const [trReason, setTrReason] = useState('');
  const [trSendNow, setTrSendNow] = useState(true);

  // Receive dialog
  const [receivingTransfer, setReceivingTransfer] = useState<InterStoreTransfer | null>(null);
  const [recvQty, setRecvQty] = useState(1);
  const [recvNotes, setRecvNotes] = useState('');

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
  const activeTransfersCount = transfers.filter((t) =>
    ['pending', 'awaiting_confirmation', 'in_transit'].includes(t.status)
  ).length;

  const availableLotsForModal = useMemo(() => {
    if (!activeLoan || activeLoan.direction !== 'owed_by_us') return [];
    return sortLotsFefo(
      lots.filter((l) => l.flavorId === activeLoan.flavorId),
      refDate
    );
  }, [activeLoan, lots, refDate]);

  const selectedLotObj = availableLotsForModal.find((l) => l.id === selectedLotId) || null;
  const selectedTransferLot = validLots.find((l) => l.id === trLotId) || validLots[0] || null;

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

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!trDestId || !selectedTransferLot) {
      setError('Selecione a unidade de destino e um lote válido.');
      return;
    }
    setSubmitting(true);
    try {
      await onCreateTransfer({
        destinationTenantId: trDestId,
        sourceLotId: selectedTransferLot.id,
        qty: trQty,
        reason: trReason,
        sendNow: trSendNow,
      });
      setShowNewTransfer(false);
      setTrReason('');
      setSuccessMsg(
        trSendNow
          ? 'Transferência enviada com código único partilhado. A unidade de destino foi notificada.'
          : 'Transferência criada em estado pendente.'
      );
    } catch (err) {
      setError((err as Error).message || 'Erro ao criar transferência.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingTransfer) return;
    setError(null);
    setSubmitting(true);
    try {
      await onReceiveTransfer(receivingTransfer.id, {
        qtyReceived: recvQty,
        notes: recvNotes,
      });
      setReceivingTransfer(null);
      setRecvNotes('');
      setSuccessMsg(
        'Receção confirmada. Novo lote criado com a validade original e rastreabilidade preservada.'
      );
    } catch (err) {
      setError((err as Error).message || 'Erro ao confirmar receção.');
    } finally {
      setSubmitting(false);
    }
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
    if (activeLoan.direction === 'owed_by_us' && (!selectedLotObj || returnQty > selectedLotObj.qtyRemaining)) {
      setError('Selecione um lote válido com stock suficiente.');
      return;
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
        <p className="py-5 text-sm text-[#5B665F]">
          {direction === 'owed_by_us'
            ? 'Sem empréstimos manuais recebidos de outras unidades.'
            : 'Sem empréstimos manuais enviados a outras unidades.'}
        </p>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[740px] border-collapse text-left text-sm">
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
                    {ln.isDemo ? <span className="ml-1.5 text-[10px] text-[#5B665F]">(Demo)</span> : null}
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
                  <td className="font-mono-num px-3 py-3 text-right font-bold">{pending}</td>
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
                      {ln.status === 'settled' ? 'Liquidado' : ln.status === 'partial' ? 'Parcial' : 'Em aberto'}
                    </span>
                  </td>
                  <td className="pl-3 py-3 text-right">
                    {pending > 0 && canMutate ? (
                      <button
                        type="button"
                        onClick={() => openModalForLoan(ln)}
                        className="rounded-lg border border-[#1E4D3B] px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#EAF2EE] whitespace-nowrap"
                      >
                        Registar Devolução
                      </button>
                    ) : pending === 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Concluído
                      </span>
                    ) : (
                      <span className="text-xs text-[#5B665F]">Leitura</span>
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
      {error && !showNewTransfer && !receivingTransfer && !activeLoan ? (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]"
        >
          {error}
        </div>
      ) : null}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card-interactive rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#5B665F]">Transferências ativas</span>
            <ArrowLeftRight className="h-4 w-4 text-[#1E4D3B]" />
          </div>
          <div className="tabular-display mt-1 text-3xl font-bold text-[#1E4D3B]">
            {activeTransfersCount}
          </div>
          <p className="mt-1 text-xs text-[#5B665F]">Fluxo bilateral com código único</p>
        </div>

        <div className="card-interactive rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#5B665F]">
              A. O que {storeName} deve
            </span>
            <ArrowUpRight className="h-4 w-4 text-[#D97706]" />
          </div>
          <div className="tabular-display mt-1 text-3xl font-bold text-[#1A241E]">
            {pendingByUs} un.
          </div>
          <p className="mt-1 text-xs text-[#5B665F]">Empréstimos manuais recebidos pendentes</p>
        </div>

        <div className="card-interactive rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#5B665F]">
              B. O que devem a {storeName}
            </span>
            <ArrowDownLeft className="h-4 w-4 text-[#1E4D3B]" />
          </div>
          <div className="tabular-display mt-1 text-3xl font-bold text-[#1E4D3B]">
            {pendingToUs} un.
          </div>
          <p className="mt-1 text-xs text-[#5B665F]">Empréstimos manuais enviados a receber</p>
        </div>
      </div>

      {/* Integrated Bilateral Inter-Store Transfers */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Transferências Inter-Lojas Integradas
            </h2>
            <p className="text-xs text-[#5B665F]">
              Sem dupla contagem: a origem abate no envio e o destino soma apenas ao confirmar a
              receção, preservando a validade original.
            </p>
          </div>
          {canMutate ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                if (!trDestId && otherStores[0]) setTrDestId(otherStores[0].id);
                if (!trLotId && validLots[0]) setTrLotId(validLots[0].id);
                setShowNewTransfer(true);
              }}
              disabled={otherStores.length === 0 || validLots.length === 0}
              className="pressable inline-flex items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>Nova Transferência</span>
            </button>
          ) : null}
        </div>

        {transfers.length === 0 ? (
          <p className="py-5 text-sm text-[#5B665F]">
            Ainda não existem transferências inter-lojas registadas para esta unidade.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2DFD5] font-semibold uppercase tracking-wide text-[#5B665F]">
                  <th className="py-2 pr-3">Código</th>
                  <th className="px-3 py-2">Fluxo</th>
                  <th className="px-3 py-2">Produto / Validade</th>
                  <th className="px-3 py-2 text-right">Qtd</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="pl-3 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {transfers.map((tr) => {
                  const st = TRANSFER_STATUS_META[tr.status] || TRANSFER_STATUS_META.pending;
                  const isOutgoing = tr.directionForActiveTenant === 'outgoing';
                  return (
                    <tr key={tr.id} className="hover:bg-[#F6F5F0]/60">
                      <td className="py-3 pr-3 font-mono font-semibold text-[#1A241E]">
                        {tr.transferCode}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-[#1A241E]">
                          {isOutgoing ? 'Saída →' : 'Entrada ←'}{' '}
                          {isOutgoing ? tr.destinationTenantName : tr.originTenantName}
                        </div>
                        <div className="text-[11px] text-[#5B665F]">{tr.reason || tr.notes || '—'}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-[#1A241E]">
                          {tr.flavorNameSnapshot}{' '}
                          <span className="text-[#5B665F]">({tr.categoryNameSnapshot})</span>
                        </div>
                        <div className="font-mono text-[11px] text-[#5B665F]">
                          Val. {tr.expiryDate}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold">
                        {tr.status === 'partially_received'
                          ? `${tr.qtyReceived}/${tr.qtySent}`
                          : tr.qtySent > 0
                            ? tr.qtySent
                            : tr.qtyRequested}{' '}
                        un.
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded border px-2 py-0.5 font-semibold whitespace-nowrap ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="pl-3 py-3 text-right">
                        {canMutate ? (
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {isOutgoing && tr.status === 'pending' ? (
                              <button
                                type="button"
                                onClick={() => void onSendTransfer(tr.id)}
                                className="inline-flex items-center gap-1 rounded bg-[#1E4D3B] px-2.5 py-1 font-semibold text-white"
                              >
                                <Send className="h-3 w-3" /> Enviar
                              </button>
                            ) : null}
                            {!isOutgoing && tr.status === 'in_transit' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReceivingTransfer(tr);
                                    setRecvQty(tr.qtySent);
                                    setRecvNotes('');
                                    setError(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-[#1E4D3B] px-2.5 py-1 font-semibold text-white"
                                >
                                  <PackageCheck className="h-3 w-3" /> Confirmar receção
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onCloseTransfer(tr.id, {
                                      action: 'reject',
                                      notes: 'Recusada pela unidade de destino.',
                                    })
                                  }
                                  className="rounded border border-[#FECACA] px-2.5 py-1 font-semibold text-[#991B1B]"
                                >
                                  Recusar
                                </button>
                              </>
                            ) : null}
                            {isOutgoing && ['pending', 'awaiting_confirmation', 'in_transit'].includes(tr.status) ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void onCloseTransfer(tr.id, {
                                    action: 'cancel',
                                    notes: 'Cancelada pela unidade de origem.',
                                  })
                                }
                                className="rounded border border-[#E2DFD5] px-2.5 py-1 font-medium text-[#5B665F] hover:bg-[#EFECE4]"
                              >
                                Cancelar
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[#5B665F]">Leitura</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Legacy Manual Loans Preserved */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <h2 className="mb-3 font-display text-base font-bold text-[#1A241E]">
          A. Empréstimos Manuais Recebidos (Devemos Devolver)
        </h2>
        {renderLoanTable(owedByUs, 'owed_by_us')}
      </section>

      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <h2 className="mb-3 font-display text-base font-bold text-[#1A241E]">
          B. Empréstimos Manuais Enviados (Devem-nos Devolver)
        </h2>
        {renderLoanTable(owedToUs, 'owed_to_us')}
      </section>

      {/* New Transfer Modal */}
      <AnimatedDialog
        open={showNewTransfer}
        onClose={() => setShowNewTransfer(false)}
        ariaLabel="Nova Transferência Inter-Lojas"
      >
        <form onSubmit={handleConfirmTransfer} className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold">Nova Transferência Inter-Lojas</h3>
            <button
              type="button"
              onClick={() => setShowNewTransfer(false)}
              className="rounded p-1 text-[#5B665F] hover:bg-[#EFECE4]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {error ? (
            <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              {error}
            </div>
          ) : null}
          <div>
            <label htmlFor="tr-dest" className="block text-xs font-semibold text-[#5B665F]">
              Unidade de Destino
            </label>
            <select
              id="tr-dest"
              value={trDestId}
              onChange={(e) => setTrDestId(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm"
            >
              {otherStores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.location})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="tr-lot" className="block text-xs font-semibold text-[#5B665F]">
              Lote de Origem (válidos)
            </label>
            <select
              id="tr-lot"
              value={selectedTransferLot?.id || ''}
              onChange={(e) => setTrLotId(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 font-mono text-xs"
            >
              {validLots.map((l) => (
                <option key={l.id} value={l.id}>
                  {flavorMap.get(l.flavorId)?.name || l.flavorId} · {l.id} · Val. {l.expiryDate} ({l.qtyRemaining} un.)
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tr-qty" className="block text-xs font-semibold text-[#5B665F]">
                Quantidade
              </label>
              <input
                id="tr-qty"
                type="number"
                min={1}
                max={selectedTransferLot?.qtyRemaining || 1}
                value={trQty}
                onChange={(e) => setTrQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm font-semibold"
              />
            </div>
            <div>
              <label htmlFor="tr-reason" className="block text-xs font-semibold text-[#5B665F]">
                Motivo
              </label>
              <input
                id="tr-reason"
                type="text"
                placeholder="Ex.: Excedente FEFO"
                value={trReason}
                onChange={(e) => setTrReason(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#5B665F]">
            <input
              type="checkbox"
              checked={trSendNow}
              onChange={(e) => setTrSendNow(e.target.checked)}
            />
            <span>Enviar imediatamente (abate na origem e notifica destino)</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowNewTransfer(false)}
              className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-semibold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white"
            >
              {submitting ? 'A enviar...' : 'Registar Transferência'}
            </button>
          </div>
        </form>
      </AnimatedDialog>

      {/* Receive Transfer Modal */}
      <AnimatedDialog
        open={Boolean(receivingTransfer)}
        onClose={() => setReceivingTransfer(null)}
        ariaLabel="Confirmar Receção de Transferência"
      >
        {receivingTransfer ? (
          <form onSubmit={handleConfirmReceive} className="space-y-4">
            <h3 className="font-display text-base font-bold">
              Confirmar receção — {receivingTransfer.transferCode}
            </h3>
            {error ? (
              <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                {error}
              </div>
            ) : null}
            <div className="rounded-lg bg-[#F6F5F0] p-3 text-xs space-y-1">
              <div>
                <strong>Origem:</strong> {receivingTransfer.originTenantName}
              </div>
              <div>
                <strong>Produto:</strong> {receivingTransfer.flavorNameSnapshot} (Val.{' '}
                {receivingTransfer.expiryDate})
              </div>
              <div>
                <strong>Enviado:</strong> {receivingTransfer.qtySent} un.
              </div>
            </div>
            <div>
              <label htmlFor="recv-qty" className="block text-xs font-semibold text-[#5B665F]">
                Quantidade efetivamente recebida
              </label>
              <input
                id="recv-qty"
                type="number"
                min={1}
                max={receivingTransfer.qtySent}
                value={recvQty}
                onChange={(e) => setRecvQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm font-semibold"
              />
              {recvQty < receivingTransfer.qtySent ? (
                <p className="mt-1 text-[11px] text-[#9A3412]">
                  Ficará registada como <strong>Parcialmente recebida</strong> e a origem será
                  notificada da diferença.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="recv-notes" className="block text-xs font-semibold text-[#5B665F]">
                Observações
              </label>
              <input
                id="recv-notes"
                type="text"
                value={recvNotes}
                onChange={(e) => setRecvNotes(e.target.value)}
                placeholder="Ex.: Recebido em bom estado / diferença de transporte"
                className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceivingTransfer(null)}
                className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white"
              >
                {submitting ? 'A confirmar...' : 'Confirmar Entrada'}
              </button>
            </div>
          </form>
        ) : null}
      </AnimatedDialog>

      {/* Manual Loan Return Modal */}
      <AnimatedDialog
        open={Boolean(activeLoan)}
        onClose={() => setActiveLoan(null)}
        ariaLabel="Registar Devolução de Empréstimo"
      >
        {activeLoan ? (
          <div>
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
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmReturn} className="space-y-4">
              {error ? (
                <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                  {error}
                </div>
              ) : null}
              <div className="rounded-lg bg-[#F6F5F0] p-3 text-xs space-y-1">
                <div>
                  <strong>Loja:</strong> {storeMap.get(activeLoan.partnerStoreId) || activeLoan.partnerStoreId}
                </div>
                <div>
                  <strong>Produto:</strong> {flavorMap.get(activeLoan.flavorId)?.name || activeLoan.flavorId}
                </div>
                <div>
                  <strong>Pendente:</strong> {activeLoan.qtyTotal - activeLoan.qtyReturned} un.
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="number"
                  min={1}
                  max={activeLoan.qtyTotal - activeLoan.qtyReturned}
                  value={returnQty}
                  onChange={(e) => setReturnQty(Math.max(1, parseInt(e.target.value || '1', 10)))}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm"
                />
                <input
                  type="date"
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm"
                />
              </div>
              {activeLoan.direction === 'owed_to_us' ? (
                <input
                  type="date"
                  value={returnExpiry}
                  onChange={(e) => setReturnExpiry(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 font-mono text-sm"
                />
              ) : (
                <select
                  value={selectedLotId}
                  onChange={(e) => setSelectedLotId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 font-mono text-xs"
                >
                  {availableLotsForModal.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.id} · Val. {l.expiryDate} · {l.qtyRemaining} un.
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                placeholder="Observações (opcional)"
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActiveLoan(null)}
                  className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white"
                >
                  Confirmar Devolução
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </AnimatedDialog>
    </div>
  );
}
