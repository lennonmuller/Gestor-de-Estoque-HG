import { addDaysIso, diffDays, isLotExpired } from './fefo';
import type {
  AppSettings,
  DailySalesLog,
  DashboardMetrics,
  FinancialMetrics,
  InventoryLossRecord,
  JuiceLot,
  LoanRecord,
  LossReason,
  LossReportMetrics,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
  WasteMetrics,
} from './types';

export const LOSS_REASON_LABELS: Record<LossReason, string> = {
  expiry: 'Vencimento',
  damage: 'Danificação',
  operational: 'Perda operacional',
  stock_adjustment: 'Ajuste de estoque',
  other: 'Outros',
};

function previousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function computeDashboardMetrics(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  salesLogs: DailySalesLog[];
  operations: OperationRecord[];
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
}): DashboardMetrics {
  const {
    categories,
    flavors,
    lots,
    loans,
    salesLogs,
    operations,
    targets,
    settings,
    refDate,
  } = params;

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));

  const validLots = lots.filter((l) => l.qtyRemaining > 0 && !isLotExpired(l, refDate));
  const expiredLots = lots.filter((l) => l.qtyRemaining > 0 && isLotExpired(l, refDate));

  const totalAvailable = validLots.reduce((s, l) => s + l.qtyRemaining, 0);
  const expiredQty = expiredLots.reduce((s, l) => s + l.qtyRemaining, 0);

  const byCategoryMap = new Map<string, number>();
  for (const cat of categories) byCategoryMap.set(cat.id, 0);
  for (const lot of validLots) {
    const fl = flavorMap.get(lot.flavorId);
    if (!fl) continue;
    byCategoryMap.set(fl.categoryId, (byCategoryMap.get(fl.categoryId) ?? 0) + lot.qtyRemaining);
  }

  const byCategory = categories
    .filter((c) => c.active)
    .map((c) => ({
      categoryId: c.id,
      name: c.name,
      qty: byCategoryMap.get(c.id) ?? 0,
    }));

  const findCatQty = (needle: string) =>
    byCategory.find((c) => c.name.toLowerCase().includes(needle))?.qty ?? 0;

  const coldPressedQty = findCatQty('cold');
  const kombuchaQty = findCatQty('kombucha');
  const shotsQty = findCatQty('shot');

  const expiringSoonQty = validLots
    .filter((l) => diffDays(refDate, l.expiryDate) <= settings.alertThresholds.warningDays)
    .reduce((s, l) => s + l.qtyRemaining, 0);

  const lentOutPendingQty = loans
    .filter((l) => l.direction === 'owed_to_us' && l.status !== 'settled')
    .reduce((s, l) => s + Math.max(0, l.qtyTotal - l.qtyReturned), 0);

  const borrowedPendingQty = loans
    .filter((l) => l.direction === 'owed_by_us' && l.status !== 'settled')
    .reduce((s, l) => s + Math.max(0, l.qtyTotal - l.qtyReturned), 0);

  // At risk of waste: units in lots that exceed capacity over remaining days
  let atRiskWasteQty = 0;
  for (const t of targets) {
    if (t.transferRecommended) {
      for (const b of t.lotBreakdown) {
        if (b.daysLeft <= settings.alertThresholds.warningDays) {
          const maxSellable = t.dailyCapacity * b.daysLeft;
          if (b.qtyRemaining > maxSellable) {
            atRiskWasteQty += b.qtyRemaining - maxSellable;
          }
        }
      }
    }
  }

  const byFlavor = flavors
    .filter((f) => f.active)
    .map((f) => {
      const qty = validLots
        .filter((l) => l.flavorId === f.id)
        .reduce((s, l) => s + l.qtyRemaining, 0);
      return {
        flavorId: f.id,
        name: f.name,
        categoryName: catMap.get(f.categoryId)?.name ?? '',
        qty,
      };
    });

  // Expiry buckets
  let bExpired = expiredQty;
  let bCritical = 0;
  let bWarning = 0;
  let bSafe = 0;
  for (const l of validLots) {
    const left = diffDays(refDate, l.expiryDate);
    if (left <= settings.alertThresholds.criticalDays) bCritical += l.qtyRemaining;
    else if (left <= settings.alertThresholds.warningDays) bWarning += l.qtyRemaining;
    else bSafe += l.qtyRemaining;
  }

  const expiryBuckets = [
    { label: 'Vencidos', severity: 'red' as const, qty: bExpired },
    {
      label: `Crítico (≤${settings.alertThresholds.criticalDays}d)`,
      severity: 'orange' as const,
      qty: bCritical,
    },
    {
      label: `Próximo (≤${settings.alertThresholds.warningDays}d)`,
      severity: 'yellow' as const,
      qty: bWarning,
    },
    {
      label: `Regular (>${settings.alertThresholds.warningDays}d)`,
      severity: 'green' as const,
      qty: bSafe,
    },
  ];

  // Last 10 days daily flows & sales
  const dailyFlows: Array<{ date: string; inflows: number; outflows: number; sales: number }> = [];
  for (let offset = -9; offset <= 0; offset++) {
    const d = addDaysIso(refDate, offset);
    const opsOnDay = operations.filter((o) => o.timestamp.slice(0, 10) === d);
    const inflows = opsOnDay
      .filter((o) => o.qtyDelta > 0)
      .reduce((s, o) => s + o.qtyDelta, 0);
    const outflows = opsOnDay
      .filter((o) => o.qtyDelta < 0)
      .reduce((s, o) => s + Math.abs(o.qtyDelta), 0);
    const sales = salesLogs
      .filter((s) => s.saleDate === d)
      .reduce((s, l) => s + l.qtySold, 0);
    dailyFlows.push({ date: d, inflows, outflows, sales });
  }

  // Turnover ranking over last 14 days
  const cutoff = addDaysIso(refDate, -14);
  const turnover = flavors
    .filter((f) => f.active)
    .map((f) => {
      const soldPeriod = salesLogs
        .filter((s) => s.flavorId === f.id && s.saleDate >= cutoff)
        .reduce((s, l) => s + l.qtySold, 0);
      const availableQty = validLots
        .filter((l) => l.flavorId === f.id)
        .reduce((s, l) => s + l.qtyRemaining, 0);
      const denom = Math.max(1, availableQty + soldPeriod);
      return {
        flavorId: f.id,
        name: f.name,
        categoryName: catMap.get(f.categoryId)?.name ?? '',
        soldPeriod,
        availableQty,
        turnoverRate: Number(((soldPeriod / denom) * 100).toFixed(1)),
      };
    })
    .sort((a, b) => b.soldPeriod - a.soldPeriod);

  return {
    totalAvailable,
    byCategory,
    coldPressedQty,
    kombuchaQty,
    shotsQty,
    expiringSoonQty,
    expiredQty,
    lentOutPendingQty,
    borrowedPendingQty,
    atRiskWasteQty,
    byFlavor,
    expiryBuckets,
    dailyFlows,
    turnover,
  };
}

export function computeWasteMetrics(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  losses?: InventoryLossRecord[];
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
}): WasteMetrics {
  const { categories, flavors, lots, loans, losses = [], targets, settings, refDate } = params;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));

  const activeLosses = losses.filter((l) => l.status === 'active');
  const activeAutoLotIds = new Set(
    activeLosses.filter((l) => l.source === 'auto_expiry').map((l) => l.lotId)
  );

  // Unprocessed expired lots still sitting with qtyRemaining > 0
  const pendingExpired = lots.filter(
    (l) => l.qtyRemaining > 0 && isLotExpired(l, refDate) && !activeAutoLotIds.has(l.id)
  );
  const pendingExpiredUnits = pendingExpired.reduce((s, l) => s + l.qtyRemaining, 0);
  const writtenOffUnits = activeLosses.reduce((s, l) => s + l.qtyLost, 0);
  const expiredUnits = writtenOffUnits + pendingExpiredUnits;

  let anyCost = false;
  let valueSum = 0;

  for (const loss of activeLosses) {
    if (loss.totalEstimatedLoss !== null) {
      anyCost = true;
      valueSum += loss.totalEstimatedLoss;
    }
  }

  const expiredLots = pendingExpired.map((l) => {
    const fl = flavorMap.get(l.flavorId);
    const loss = l.unitCost !== null ? Number((l.unitCost * l.qtyRemaining).toFixed(2)) : null;
    if (loss !== null) {
      anyCost = true;
      valueSum += loss;
    }
    return {
      lotId: l.id,
      flavorName: fl?.name ?? l.flavorId,
      categoryName: fl ? catMap.get(fl.categoryId) ?? '' : '',
      qtyExpired: l.qtyRemaining,
      expiryDate: l.expiryDate,
      estimatedLoss: loss,
    };
  });

  // Also compute current month vs previous month loss KPIs
  const currentMonth = refDate.slice(0, 7);
  const prevMonth = previousMonthKey(currentMonth);
  let currentMonthUnits = 0;
  let previousMonthUnits = 0;
  let currentMonthHasCost = false;
  let currentMonthValueSum = 0;

  for (const loss of activeLosses) {
    const m = (loss.writeOffDate || loss.expiryDate).slice(0, 7);
    if (m === currentMonth) {
      currentMonthUnits += loss.qtyLost;
      if (loss.totalEstimatedLoss !== null) {
        currentMonthHasCost = true;
        currentMonthValueSum += loss.totalEstimatedLoss;
      }
    } else if (m === prevMonth) {
      previousMonthUnits += loss.qtyLost;
    }
  }
  for (const l of pendingExpired) {
    const m = l.expiryDate.slice(0, 7);
    if (m === currentMonth) {
      currentMonthUnits += l.qtyRemaining;
      if (l.unitCost !== null) {
        currentMonthHasCost = true;
        currentMonthValueSum += l.unitCost * l.qtyRemaining;
      }
    } else if (m === prevMonth) {
      previousMonthUnits += l.qtyRemaining;
    }
  }

  const momDeltaPct =
    previousMonthUnits > 0
      ? Number((((currentMonthUnits - previousMonthUnits) / previousMonthUnits) * 100).toFixed(1))
      : null;

  const totalEnteredQty = lots.reduce((s, l) => s + l.qtyInitial, 0);
  const wastePctOfEntries =
    totalEnteredQty > 0 ? Number(((expiredUnits / totalEnteredQty) * 100).toFixed(1)) : 0;

  // Units transferred to other stores before expiry (prevented waste)
  const transferredBeforeExpiryUnits = loans
    .filter((l) => l.direction === 'owed_to_us' && l.expiryDate >= l.loanDate)
    .reduce((s, l) => s + l.qtyTotal, 0);

  const atRiskUnits = targets.reduce((sum, t) => {
    if (!t.transferRecommended) return sum;
    for (const b of t.lotBreakdown) {
      if (b.daysLeft <= settings.alertThresholds.warningDays) {
        sum += Math.max(0, b.qtyRemaining - t.dailyCapacity * b.daysLeft);
      }
    }
    return sum;
  }, 0);

  const byMonthMap = new Map<string, { expiredUnits: number; transferredUnits: number }>();
  for (const loss of activeLosses) {
    const m = (loss.writeOffDate || loss.expiryDate).slice(0, 7);
    const cur = byMonthMap.get(m) ?? { expiredUnits: 0, transferredUnits: 0 };
    cur.expiredUnits += loss.qtyLost;
    byMonthMap.set(m, cur);
  }
  for (const l of pendingExpired) {
    const m = l.expiryDate.slice(0, 7);
    const cur = byMonthMap.get(m) ?? { expiredUnits: 0, transferredUnits: 0 };
    cur.expiredUnits += l.qtyRemaining;
    byMonthMap.set(m, cur);
  }
  for (const ln of loans) {
    if (ln.direction === 'owed_to_us') {
      const m = ln.loanDate.slice(0, 7);
      const cur = byMonthMap.get(m) ?? { expiredUnits: 0, transferredUnits: 0 };
      cur.transferredUnits += ln.qtyTotal;
      byMonthMap.set(m, cur);
    }
  }

  const byMonth = Array.from(byMonthMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, v]) => ({ month, ...v }));

  return {
    expiredUnits,
    pendingExpiredUnits,
    writtenOffUnits,
    expiredValue: anyCost ? Number(valueSum.toFixed(2)) : null,
    currentMonthUnits,
    previousMonthUnits,
    currentMonthValue: currentMonthHasCost ? Number(currentMonthValueSum.toFixed(2)) : null,
    momDeltaPct,
    wastePctOfEntries,
    transferredBeforeExpiryUnits,
    atRiskUnits,
    expiredLots,
    byMonth,
  };
}

export function computeLossReportMetrics(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  salesLogs: DailySalesLog[];
  losses: InventoryLossRecord[];
  refDate: string;
}): LossReportMetrics {
  const { lots, salesLogs, losses, refDate } = params;
  const activeLosses = losses.filter((l) => l.status === 'active');

  const totalLostQty = activeLosses.reduce((s, l) => s + l.qtyLost, 0);
  const expiryLostQty = activeLosses
    .filter((l) => l.reason === 'expiry')
    .reduce((s, l) => s + l.qtyLost, 0);

  let hasAnyCostedLoss = false;
  let totalFinancialSum = 0;
  for (const loss of activeLosses) {
    if (loss.totalEstimatedLoss !== null) {
      hasAnyCostedLoss = true;
      totalFinancialSum += loss.totalEstimatedLoss;
    }
  }

  const affectedLotsSet = new Set(activeLosses.map((l) => l.lotId));

  // Grouping maps
  const byCatMap = new Map<string, { name: string; qty: number; value: number; hasCost: boolean }>();
  const byFlavorMap = new Map<
    string,
    { name: string; categoryName: string; qty: number; value: number; hasCost: boolean }
  >();
  const byReasonMap = new Map<
    LossReason,
    { reason: LossReason; label: string; qty: number; value: number; hasCost: boolean }
  >();
  const byMonthMap = new Map<
    string,
    {
      month: string;
      qtyLost: number;
      financialSum: number;
      hasCost: boolean;
      boughtQty: number;
      soldQty: number;
    }
  >();

  const ensureMonth = (month: string) => {
    let entry = byMonthMap.get(month);
    if (!entry) {
      entry = { month, qtyLost: 0, financialSum: 0, hasCost: false, boughtQty: 0, soldQty: 0 };
      byMonthMap.set(month, entry);
    }
    return entry;
  };

  for (const loss of activeLosses) {
    const catKey = loss.categoryNameSnapshot || 'Sem categoria';
    const catEntry = byCatMap.get(catKey) ?? { name: catKey, qty: 0, value: 0, hasCost: false };
    catEntry.qty += loss.qtyLost;
    if (loss.totalEstimatedLoss !== null) {
      catEntry.hasCost = true;
      catEntry.value += loss.totalEstimatedLoss;
    }
    byCatMap.set(catKey, catEntry);

    const flKey = `${catKey}::${loss.flavorNameSnapshot}`;
    const flEntry = byFlavorMap.get(flKey) ?? {
      name: loss.flavorNameSnapshot || 'Produto',
      categoryName: catKey,
      qty: 0,
      value: 0,
      hasCost: false,
    };
    flEntry.qty += loss.qtyLost;
    if (loss.totalEstimatedLoss !== null) {
      flEntry.hasCost = true;
      flEntry.value += loss.totalEstimatedLoss;
    }
    byFlavorMap.set(flKey, flEntry);

    const rEntry = byReasonMap.get(loss.reason) ?? {
      reason: loss.reason,
      label: LOSS_REASON_LABELS[loss.reason] || loss.reason,
      qty: 0,
      value: 0,
      hasCost: false,
    };
    rEntry.qty += loss.qtyLost;
    if (loss.totalEstimatedLoss !== null) {
      rEntry.hasCost = true;
      rEntry.value += loss.totalEstimatedLoss;
    }
    byReasonMap.set(loss.reason, rEntry);

    const mEntry = ensureMonth((loss.writeOffDate || loss.expiryDate).slice(0, 7));
    mEntry.qtyLost += loss.qtyLost;
    if (loss.totalEstimatedLoss !== null) {
      mEntry.hasCost = true;
      mEntry.financialSum += loss.totalEstimatedLoss;
    }
  }

  let boughtQty = 0;
  for (const l of lots) {
    boughtQty += l.qtyInitial;
    const mEntry = ensureMonth(l.entryDate.slice(0, 7));
    mEntry.boughtQty += l.qtyInitial;
  }

  let soldQty = 0;
  for (const s of salesLogs) {
    soldQty += s.qtySold;
    const mEntry = ensureMonth(s.saleDate.slice(0, 7));
    mEntry.soldQty += s.qtySold;
  }

  const byCategory = Array.from(byCatMap.values())
    .sort((a, b) => b.qty - a.qty)
    .map((c) => ({
      name: c.name,
      qty: c.qty,
      value: c.hasCost ? Number(c.value.toFixed(2)) : null,
    }));

  const byFlavor = Array.from(byFlavorMap.values())
    .sort((a, b) => b.qty - a.qty)
    .map((f) => ({
      name: f.name,
      categoryName: f.categoryName,
      qty: f.qty,
      value: f.hasCost ? Number(f.value.toFixed(2)) : null,
    }));

  const byReason = Array.from(byReasonMap.values())
    .sort((a, b) => b.qty - a.qty)
    .map((r) => ({
      reason: r.reason,
      label: r.label,
      qty: r.qty,
      value: r.hasCost ? Number(r.value.toFixed(2)) : null,
    }));

  const byMonth = Array.from(byMonthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({
      month: m.month,
      qtyLost: m.qtyLost,
      financialLoss: m.hasCost ? Number(m.financialSum.toFixed(2)) : null,
      boughtQty: m.boughtQty,
      soldQty: m.soldQty,
    }));

  const currentMonth = refDate.slice(0, 7);
  const prevMonth = previousMonthKey(currentMonth);
  const curMonthEntry = byMonthMap.get(currentMonth);
  const prevMonthEntry = byMonthMap.get(prevMonth);
  const currentMonthUnits = curMonthEntry?.qtyLost ?? 0;
  const previousMonthUnits = prevMonthEntry?.qtyLost ?? 0;
  const currentMonthValue = curMonthEntry?.hasCost
    ? Number(curMonthEntry.financialSum.toFixed(2))
    : null;
  const momDeltaPct =
    previousMonthUnits > 0
      ? Number((((currentMonthUnits - previousMonthUnits) / previousMonthUnits) * 100).toFixed(1))
      : null;

  const wastePctVsEntries =
    boughtQty > 0 ? Number(((totalLostQty / boughtQty) * 100).toFixed(1)) : 0;

  return {
    totalLostQty,
    expiryLostQty,
    estimatedFinancialLoss: hasAnyCostedLoss ? Number(totalFinancialSum.toFixed(2)) : null,
    hasAnyCostedLoss,
    affectedLotsCount: affectedLotsSet.size,
    topLostFlavor: byFlavor[0] ? { name: byFlavor[0].name, qty: byFlavor[0].qty } : null,
    topWasteCategory: byCategory[0] ? { name: byCategory[0].name, qty: byCategory[0].qty } : null,
    totalEnteredQty: boughtQty,
    wastePctVsEntries,
    currentMonthUnits,
    previousMonthUnits,
    currentMonthValue,
    momDeltaPct,
    byMonth,
    byCategory,
    byFlavor,
    byReason,
    comparison: {
      boughtQty,
      soldQty,
      lostQty: totalLostQty,
    },
  };
}

export function computeFinancialMetrics(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  salesLogs: DailySalesLog[];
  refDate: string;
}): FinancialMetrics {
  const { categories, flavors, lots, salesLogs, refDate } = params;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const purchaseLots = lots.filter((l) => l.originType === 'purchase');
  const totalPurchaseSpend = purchaseLots.reduce(
    (s, l) => s + (l.totalCost !== null ? l.totalCost : 0),
    0
  );
  const hasCostData = lots.some((l) => l.unitCost !== null && l.unitCost > 0);
  const hasSellingPriceData = flavors.some((f) => f.sellingPrice !== null && f.sellingPrice > 0);

  let inventoryCostValue = 0;
  let inventoryRetailSum = 0;
  let cogsValue = 0;
  let revSum = 0;
  let marginSum = 0;

  const byFlavor = flavors
    .filter((f) => f.active)
    .map((f) => {
      const fLots = lots.filter((l) => l.flavorId === f.id);
      const validLots = fLots.filter((l) => l.qtyRemaining > 0 && !isLotExpired(l, refDate));
      const availableQty = validLots.reduce((s, l) => s + l.qtyRemaining, 0);

      const costLots = fLots.filter((l) => l.unitCost !== null && l.unitCost > 0);
      const avgUnitCost =
        costLots.length > 0
          ? Number(
              (
                costLots.reduce((s, l) => s + (l.unitCost ?? 0) * l.qtyInitial, 0) /
                Math.max(
                  1,
                  costLots.reduce((s, l) => s + l.qtyInitial, 0)
                )
              ).toFixed(2)
            )
          : null;

      const stockCostValue =
        avgUnitCost !== null
          ? Number(
              validLots
                .reduce((s, l) => s + (l.unitCost ?? avgUnitCost) * l.qtyRemaining, 0)
                .toFixed(2)
            )
          : null;
      if (stockCostValue !== null) inventoryCostValue += stockCostValue;

      const stockRetailValue =
        f.sellingPrice !== null ? Number((availableQty * f.sellingPrice).toFixed(2)) : null;
      if (stockRetailValue !== null) inventoryRetailSum += stockRetailValue;

      const soldQty = salesLogs
        .filter((s) => s.flavorId === f.id)
        .reduce((s, l) => s + l.qtySold, 0);

      const cogs = avgUnitCost !== null ? Number((soldQty * avgUnitCost).toFixed(2)) : null;
      if (cogs !== null) cogsValue += cogs;

      const revenue =
        f.sellingPrice !== null ? Number((soldQty * f.sellingPrice).toFixed(2)) : null;
      if (revenue !== null) revSum += revenue;

      const margin =
        revenue !== null && cogs !== null ? Number((revenue - cogs).toFixed(2)) : null;
      if (margin !== null) marginSum += margin;

      return {
        flavorId: f.id,
        flavorName: f.name,
        categoryName: catMap.get(f.categoryId) ?? '',
        availableQty,
        avgUnitCost,
        stockCostValue,
        stockRetailValue,
        sellingPrice: f.sellingPrice,
        soldQty,
        cogs,
        revenue,
        margin,
      };
    });

  return {
    totalPurchaseSpend: Number(totalPurchaseSpend.toFixed(2)),
    inventoryCostValue: Number(inventoryCostValue.toFixed(2)),
    inventoryRetailValue: hasSellingPriceData ? Number(inventoryRetailSum.toFixed(2)) : null,
    cogsValue: Number(cogsValue.toFixed(2)),
    estimatedRevenue: hasSellingPriceData ? Number(revSum.toFixed(2)) : null,
    estimatedMargin:
      hasSellingPriceData && hasCostData ? Number(marginSum.toFixed(2)) : null,
    hasCostData,
    hasSellingPriceData,
    byFlavor,
  };
}

export function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvString(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(r.map(csvEscape).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
