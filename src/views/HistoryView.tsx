import React, { useMemo, useState } from 'react';
import { RotateCcw, Search, X } from 'lucide-react';
import { AnimatedDialog } from '../components/Motion';
import type {
  OperationRecord,
  OperationType,
  ProductCategory,
  ProductFlavor,
} from '../domain/types';

const TYPE_LABELS: Record<OperationType, { label: string; tone: string }> = {
  purchase: { label: 'Compra', tone: 'bg-[#EAF2EE] text-[#1E4D3B]' },
  loan_in: { label: 'Empréstimo Recebido', tone: 'bg-[#EFF6FF] text-[#1D4ED8]' },
  sale: { label: 'Venda FEFO', tone: 'bg-[#F0FDF4] text-[#15803D]' },
  loan_out: { label: 'Empréstimo Enviado', tone: 'bg-[#FFF7ED] text-[#D97706]' },
  return_in: { label: 'Devolução Recebida', tone: 'bg-[#EAF2EE] text-[#1E4D3B]' },
  return_out: { label: 'Devolução Enviada', tone: 'bg-[#FEFCE8] text-[#854D0E]' },
  transfer_out: { label: 'Transf. Enviada', tone: 'bg-[#FFF7ED] text-[#9A3412]' },
  transfer_in: { label: 'Transf. Recebida', tone: 'bg-[#EFF6FF] text-[#1D4ED8]' },
  transfer_reversal: { label: 'Estorno Transf.', tone: 'bg-[#F6F5F0] text-[#5B665F]' },
  expiry_writeoff: { label: 'Baixa Vencimento', tone: 'bg-[#FEF2F2] text-[#991B1B]' },
  manual_loss: { label: 'Perda Manual', tone: 'bg-[#FFF7ED] text-[#9A3412]' },
  loss_reversal: { label: 'Estorno Perda', tone: 'bg-[#EFF6FF] text-[#1D4ED8]' },
  correction: { label: 'Correção / Estorno', tone: 'bg-[#FEF2F2] text-[#C53030]' },
};

export function HistoryView({
  operations,
  categories,
  flavors,
  canCorrect = true,
  onCorrectOperation,
}: {
  operations: OperationRecord[];
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  canCorrect?: boolean;
  onCorrectOperation: (payload: {
    operationId: string;
    reason: string;
    adjustQty?: number | null;
  }) => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [correctingOp, setCorrectingOp] = useState<OperationRecord | null>(null);
  const [reason, setReason] = useState('');
  const [adjustQty, setAdjustQty] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return operations.filter((op) => {
      if (typeFilter !== 'all' && op.type !== typeFilter) return false;
      if (!q) return true;
      const fl = flavorMap.get(op.flavorId);
      const hay = `${op.id} ${op.lotId || ''} ${fl?.name || ''} ${op.originOrDest} ${op.notes}`.toLowerCase();
      return hay.includes(q);
    });
  }, [operations, typeFilter, search, flavors]);

  const openCorrection = (op: OperationRecord) => {
    setCorrectingOp(op);
    setReason('');
    setAdjustQty(String(-op.qtyDelta));
    setError(null);
  };

  const handleConfirmCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingOp) return;
    setError(null);
    if (reason.trim().length < 3) {
      setError('Indique o motivo da correção (mínimo 3 caracteres).');
      return;
    }

    setSubmitting(true);
    try {
      await onCorrectOperation({
        operationId: correctingOp.id,
        reason: reason.trim(),
        adjustQty: adjustQty.trim() ? Number(adjustQty) : null,
      });
      setCorrectingOp(null);
      setSuccessMsg('Correção registada mantendo o histórico original auditável.');
    } catch (err) {
      setError((err as Error).message || 'Não foi possível registar a correção.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {successMsg ? (
        <div
          role="status"
          className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs font-medium text-[#166534]"
        >
          {successMsg}
        </div>
      ) : null}

      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Registo Auditável de Movimentações
            </h2>
            <p className="text-xs text-[#5B665F]">
              Nenhuma operação confirmada pode ser apagada; erros são ajustados via estorno rastreável
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5B665F]" />
              <input
                type="text"
                placeholder="Procurar lote, sabor, ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 rounded-lg border border-[#E2DFD5] pl-9 pr-3 text-xs"
              />
            </div>
            <select
              aria-label="Filtrar por tipo de operação"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-9 rounded-lg border border-[#E2DFD5] bg-white px-3 text-xs"
            >
              <option value="all">Todos os tipos</option>
              {Object.entries(TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                <th className="py-2 pr-3">ID / Data-Hora</th>
                <th className="px-3 py-2">Operação</th>
                <th className="px-3 py-2">Produto / Lote</th>
                <th className="px-3 py-2 text-right">Qtd</th>
                <th className="px-3 py-2">Origem / Destino</th>
                <th className="px-3 py-2">Observações</th>
                <th className="pl-3 py-2 text-right">Correção</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DFD5]">
              {filtered.map((op) => {
                const fl = flavorMap.get(op.flavorId);
                const cat = fl ? catMap.get(fl.categoryId) || '' : '';
                const badge = TYPE_LABELS[op.type];
                return (
                  <tr key={op.id} className="hover:bg-[#F6F5F0]/60">
                    <td className="font-mono-num py-3 pr-3 text-xs">
                      <div className="font-semibold text-[#1A241E]">{op.id}</div>
                      <div className="text-[11px] text-[#5B665F]">
                        {op.timestamp.replace('T', ' ').slice(0, 16)}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${badge.tone}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <div className="font-semibold text-[#1A241E]">
                        {cat} · {fl?.name || op.flavorId}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#5B665F]">
                        {op.lotId || 'Multi-lote / Sem lote'}
                      </div>
                    </td>
                    <td
                      className={`font-mono-num px-3 py-3 text-right font-semibold ${
                        op.qtyDelta > 0 ? 'text-[#15803D]' : 'text-[#C53030]'
                      }`}
                    >
                      {op.qtyDelta > 0 ? `+${op.qtyDelta}` : op.qtyDelta}
                    </td>
                    <td className="px-3 py-3 text-xs text-[#1A241E]">{op.originOrDest}</td>
                    <td className="px-3 py-3 text-xs text-[#5B665F] max-w-[240px]">
                      {op.notes || '—'}
                    </td>
                    <td className="pl-3 py-3 text-right">
                      {!['correction', 'expiry_writeoff', 'manual_loss', 'loss_reversal'].includes(
                        op.type
                      ) && canCorrect ? (
                        <button
                          type="button"
                          onClick={() => openCorrection(op)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E2DFD5] px-2.5 py-1 text-xs font-medium text-[#1A241E] hover:bg-[#EFECE4] whitespace-nowrap"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Corrigir</span>
                        </button>
                      ) : ['expiry_writeoff', 'manual_loss'].includes(op.type) ? (
                        <span
                          className="text-[11px] font-medium text-[#5B665F]"
                          title="Utilize Estorno Auditável em Relatórios → Perdas e Desperdício"
                        >
                          Estorno em Relatórios
                        </span>
                      ) : op.relatedOpId ? (
                        <span className="font-mono-num text-[11px] text-[#5B665F]">
                          Ref. {op.relatedOpId}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#5B665F]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <AnimatedDialog
        open={Boolean(correctingOp)}
        onClose={() => setCorrectingOp(null)}
        ariaLabel="Corrigir ou Estornar Operação"
      >
        {correctingOp ? (
          <div>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#1A241E]">
                Corrigir Operação {correctingOp.id}
              </h3>
              <button
                type="button"
                onClick={() => setCorrectingOp(null)}
                className="rounded-lg p-1 text-[#5B665F] hover:bg-[#EFECE4]"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCorrection} className="space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                >
                  {error}
                </div>
              ) : null}

              <p className="text-xs text-[#5B665F]">
                O registo original permanece intacto no histórico. Esta ação cria uma nova linha de
                correção e ajusta o lote associado ({correctingOp.lotId || 'sem lote direto'}).
              </p>

              <div className="space-y-1">
                <label htmlFor="cor-adj" className="block text-xs font-semibold text-[#5B665F]">
                  Ajuste de Estoque (+ repõe / - retira)
                </label>
                <input
                  id="cor-adj"
                  type="number"
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  className="font-mono-num h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm font-semibold"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="cor-reason" className="block text-xs font-semibold text-[#5B665F]">
                  Motivo da Correção (Obrigatório)
                </label>
                <input
                  id="cor-reason"
                  type="text"
                  placeholder="Ex.: Erro de contagem na receção do lote"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2DFD5] px-3 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCorrectingOp(null)}
                  className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#C53030] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50"
                >
                  {submitting ? 'A registar...' : 'Registar Correção'}
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </AnimatedDialog>
    </div>
  );
}
