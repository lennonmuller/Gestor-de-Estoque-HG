import type {
  FefoAllocationItem,
  FefoValidationResult,
  JuiceLot,
} from './types';

export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDays(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86400000);
}

export function addDaysIso(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Rule 11: Expired products (expiryDate < refDate) are NEVER counted as available for sale.
 */
export function isLotExpired(lot: Pick<JuiceLot, 'expiryDate'>, refDate: string): boolean {
  return lot.expiryDate < refDate;
}

/**
 * Sort active non-expired lots strictly by FEFO:
 * 1) Earliest expiryDate first
 * 2) Earliest entryDate first
 * 3) Lot ID lexicographical tie-breaker
 */
export function sortLotsFefo(lots: JuiceLot[], refDate: string): JuiceLot[] {
  return lots
    .filter((l) => l.qtyRemaining > 0 && !isLotExpired(l, refDate))
    .slice()
    .sort((a, b) => {
      if (a.expiryDate !== b.expiryDate) return a.expiryDate.localeCompare(b.expiryDate);
      if (a.entryDate !== b.entryDate) return a.entryDate.localeCompare(b.entryDate);
      return a.id.localeCompare(b.id);
    });
}

export function getAvailableStockForFlavor(
  lots: JuiceLot[],
  flavorId: string,
  refDate: string
): number {
  return lots
    .filter((l) => l.flavorId === flavorId && l.qtyRemaining > 0 && !isLotExpired(l, refDate))
    .reduce((sum, l) => sum + l.qtyRemaining, 0);
}

export function getExpiredLots(lots: JuiceLot[], refDate: string): JuiceLot[] {
  return lots.filter((l) => l.qtyRemaining > 0 && isLotExpired(l, refDate));
}

export function getExpiringLots(
  lots: JuiceLot[],
  refDate: string,
  withinDays: number
): JuiceLot[] {
  return lots.filter((l) => {
    if (l.qtyRemaining <= 0 || isLotExpired(l, refDate)) return false;
    const left = diffDays(refDate, l.expiryDate);
    return left >= 0 && left <= withinDays;
  });
}

/**
 * Pure FEFO allocation validator & simulator.
 * Never mutates input lots; returns exact lot-by-lot deductions or validation error.
 */
export function allocateFefo(
  lots: JuiceLot[],
  flavorId: string,
  requestedQty: number,
  refDate: string
): FefoValidationResult {
  if (!Number.isInteger(requestedQty) || requestedQty < 0) {
    return {
      valid: false,
      error: 'A quantidade deve ser um número inteiro positivo.',
      availableQty: getAvailableStockForFlavor(lots, flavorId, refDate),
      allocations: [],
    };
  }

  const eligible = sortLotsFefo(
    lots.filter((l) => l.flavorId === flavorId),
    refDate
  );
  const availableQty = eligible.reduce((s, l) => s + l.qtyRemaining, 0);

  if (requestedQty === 0) {
    return { valid: true, availableQty, allocations: [] };
  }

  if (requestedQty > availableQty) {
    return {
      valid: false,
      error: `Estoque insuficiente: pedido de ${requestedQty} un., mas apenas ${availableQty} un. válidas disponíveis.`,
      availableQty,
      allocations: [],
    };
  }

  let remainingToDeduct = requestedQty;
  const allocations: FefoAllocationItem[] = [];

  for (const lot of eligible) {
    if (remainingToDeduct <= 0) break;
    const take = Math.min(lot.qtyRemaining, remainingToDeduct);
    allocations.push({
      lotId: lot.id,
      expiryDate: lot.expiryDate,
      deductQty: take,
      remainingAfter: lot.qtyRemaining - take,
    });
    remainingToDeduct -= take;
  }

  return {
    valid: true,
    availableQty,
    allocations,
  };
}
