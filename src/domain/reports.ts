import { addDaysIso, diffDays, isLotExpired } from './fefo';
import type {
  AppSettings,
  DailySalesLog,
  DashboardMetrics,
  FinancialMetrics,
  JuiceLot,
  LoanRecord,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
  WasteMetrics,
} from './types';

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
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
}): WasteMetrics {
  const { categories, flavors, lots, loans, targets, settings, refDate } = params;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));

  const expired = lots.filter((l) => l.qtyRemaining > 0 && isLotExpired(l, refDate));
  const expiredUnits = expired.reduce((s, l) => s + l.qtyRemaining, 0);

  let anyCost = false;
  let valueSum = 0;
  const expiredLots = expired.map((l) => {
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
  for (const l of expired) {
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
    expiredValue: anyCost ? Number(valueSum.toFixed(2)) : null,
    transferredBeforeExpiryUnits,
    atRiskUnits,
    expiredLots,
    byMonth,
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
