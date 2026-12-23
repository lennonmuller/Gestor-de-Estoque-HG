import { addDaysIso, diffDays, isLotExpired, sortLotsFefo } from './fefo';
import type {
  AppSettings,
  CalendarDaySummary,
  DailySalesLog,
  JuiceLot,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
} from './types';

export function computeShiftSplit(
  totalTarget: number,
  dayPct: number
): { dayShiftTarget: number; nightShiftTarget: number } {
  const safeTotal = Math.max(0, Math.round(totalTarget));
  const clampedPct = Math.min(100, Math.max(0, dayPct));
  const dayShiftTarget = Math.round((safeTotal * clampedPct) / 100);
  const nightShiftTarget = Math.max(0, safeTotal - dayShiftTarget);
  return { dayShiftTarget, nightShiftTarget };
}

/**
 * Smart per-product and per-lot daily targets:
 * - Only considers non-expired stock (Rule 11: never inflate targets with already expired products).
 * - Calculates required daily pace per batch = qtyRemaining / operatingDaysRemaining (inclusive of refDate).
 * - Incorporates any shortfall from previous day's unmet target (capped by non-expired available stock).
 * - Flags mathematical infeasibility when daily target exceeds daily sales capacity and suggests store transfer.
 */
export function computeDailyTargets(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  salesLogs: DailySalesLog[];
  settings: AppSettings;
  refDate: string;
}): ProductTargetDetail[] {
  const { categories, flavors, lots, salesLogs, settings, refDate } = params;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const yesterday = addDaysIso(refDate, -1);

  return flavors
    .filter((f) => f.active)
    .map((flavor) => {
      const flavorLots = lots.filter((l) => l.flavorId === flavor.id);
      const validLots = sortLotsFefo(flavorLots, refDate);
      const expiredQty = flavorLots
        .filter((l) => l.qtyRemaining > 0 && isLotExpired(l, refDate))
        .reduce((s, l) => s + l.qtyRemaining, 0);

      const availableQty = validLots.reduce((s, l) => s + l.qtyRemaining, 0);

      // Compute lot-by-lot daily requirement
      let rawRequiredPace = 0;
      const lotBreakdown = validLots.map((lot) => {
        const daysLeft = Math.max(1, diffDays(refDate, lot.expiryDate) + 1);
        const dailyNeeded = lot.qtyRemaining / daysLeft;
        rawRequiredPace += dailyNeeded;
        return {
          lotId: lot.id,
          expiryDate: lot.expiryDate,
          qtyRemaining: lot.qtyRemaining,
          daysLeft,
          dailyNeeded: Number(dailyNeeded.toFixed(1)),
        };
      });

      const todayLog = salesLogs.find(
        (s) => s.saleDate === refDate && s.flavorId === flavor.id
      );
      const yesterdayLog = salesLogs.find(
        (s) => s.saleDate === yesterday && s.flavorId === flavor.id
      );

      const soldToday = todayLog ? todayLog.qtySold : 0;
      const missedYesterday =
        yesterdayLog && yesterdayLog.targetAtClose !== null
          ? Math.max(0, yesterdayLog.targetAtClose - yesterdayLog.qtySold)
          : 0;

      // Base daily target from active batches + urgency weighting if yesterday missed
      let dailyTarget = Math.ceil(rawRequiredPace);
      if (availableQty > 0 && missedYesterday > 0) {
        // Carry over missed demand, bounded by actual available non-expired stock
        const carryPressure = Math.ceil(missedYesterday * 0.5);
        dailyTarget = Math.min(availableQty, Math.max(dailyTarget, dailyTarget + carryPressure));
      }
      if (availableQty === 0) {
        dailyTarget = 0;
      } else {
        dailyTarget = Math.min(availableQty, Math.max(1, dailyTarget));
      }

      const { dayShiftTarget, nightShiftTarget } = computeShiftSplit(
        dailyTarget,
        settings.shiftSplitDayPct
      );

      const earliest = validLots[0] ?? null;
      const daysToEarliestExpiry = earliest
        ? diffDays(refDate, earliest.expiryDate)
        : null;

      const impossibleOnCurrentCapacity =
        availableQty > 0 && dailyTarget > flavor.dailyCapacity;

      const criticalSoonLot = lotBreakdown.find(
        (b) =>
          b.daysLeft <= settings.alertThresholds.warningDays &&
          b.qtyRemaining > flavor.dailyCapacity * b.daysLeft
      );

      const transferRecommended =
        impossibleOnCurrentCapacity || Boolean(criticalSoonLot);

      let transferReason: string | null = null;
      if (transferRecommended) {
        if (criticalSoonLot) {
          transferReason = `Lote ${criticalSoonLot.lotId} tem ${criticalSoonLot.qtyRemaining} un. para ${criticalSoonLot.daysLeft} dia(s) (ritmo ${criticalSoonLot.dailyNeeded}/dia > capacidade ${flavor.dailyCapacity}/dia). Avaliar transferência entre lojas.`;
        } else {
          transferReason = `Meta necessária (${dailyTarget}/dia) excede a capacidade média de escoamento (${flavor.dailyCapacity}/dia). Avaliar transferência para outra loja.`;
        }
      }

      return {
        flavorId: flavor.id,
        flavorName: flavor.name,
        categoryId: flavor.categoryId,
        categoryName: catMap.get(flavor.categoryId) ?? 'Outros',
        availableQty,
        expiredQty,
        dailyTarget,
        dayShiftTarget,
        nightShiftTarget,
        soldToday,
        missedYesterday,
        earliestExpiry: earliest ? earliest.expiryDate : null,
        daysToEarliestExpiry,
        dailyCapacity: flavor.dailyCapacity,
        impossibleOnCurrentCapacity,
        transferRecommended,
        transferReason,
        lotBreakdown,
      };
    });
}

export function evaluateTargetStatus(
  targetQty: number,
  soldQty: number,
  hasRecord: boolean
): 'green' | 'orange' | 'red' | 'gray' {
  if (!hasRecord) return 'gray';
  if (targetQty <= 0) {
    return soldQty > 0 ? 'green' : 'gray';
  }
  const pct = (soldQty / targetQty) * 100;
  if (pct >= 100) return 'green';
  if (pct >= 70) return 'orange';
  return 'red';
}

export function buildTargetCalendar(params: {
  refDate: string;
  daysCount: number;
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  salesLogs: DailySalesLog[];
  currentTargets: ProductTargetDetail[];
  settings: AppSettings;
}): CalendarDaySummary[] {
  const { refDate, daysCount, categories, flavors, salesLogs, currentTargets, settings } =
    params;

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const currentTargetTotal = currentTargets.reduce((s, t) => s + t.dailyTarget, 0);

  const logsByDate = new Map<string, DailySalesLog[]>();
  for (const log of salesLogs) {
    const arr = logsByDate.get(log.saleDate) ?? [];
    arr.push(log);
    logsByDate.set(log.saleDate, arr);
  }

  const out: CalendarDaySummary[] = [];
  for (let offset = -(daysCount - 1); offset <= 0; offset++) {
    const date = addDaysIso(refDate, offset);
    const dayLogs = logsByDate.get(date) ?? [];
    const hasRecord = dayLogs.length > 0;

    const soldQty = dayLogs.reduce((s, l) => s + l.qtySold, 0);
    const dayShiftSold = dayLogs.reduce((s, l) => s + l.qtyDayShift, 0);
    const nightShiftSold = dayLogs.reduce((s, l) => s + l.qtyNightShift, 0);

    let targetQty = 0;
    let dayShiftTarget = 0;
    let nightShiftTarget = 0;
    if (date === refDate) {
      targetQty = currentTargetTotal;
      dayShiftTarget = currentTargets.reduce((s, t) => s + t.dayShiftTarget, 0);
      nightShiftTarget = currentTargets.reduce((s, t) => s + t.nightShiftTarget, 0);
    } else if (hasRecord) {
      targetQty = dayLogs.reduce(
        (s, l) => s + (l.targetAtClose !== null ? l.targetAtClose : l.qtySold),
        0
      );
      const split = computeShiftSplit(targetQty, settings.shiftSplitDayPct);
      dayShiftTarget = split.dayShiftTarget;
      nightShiftTarget = split.nightShiftTarget;
    }

    const pct =
      targetQty > 0 ? Math.round((soldQty / targetQty) * 100) : soldQty > 0 ? 100 : 0;

    const status = evaluateTargetStatus(targetQty, soldQty, hasRecord);

    const products = dayLogs.map((l) => {
      const fl = flavorMap.get(l.flavorId);
      const liveTarget =
        date === refDate
          ? currentTargets.find((t) => t.flavorId === l.flavorId)?.dailyTarget ?? 0
          : l.targetAtClose ?? l.qtySold;
      return {
        flavorId: l.flavorId,
        flavorName: fl?.name ?? l.flavorId,
        categoryName: fl ? catMap.get(fl.categoryId) ?? '' : '',
        soldQty: l.qtySold,
        targetQty: liveTarget,
      };
    });

    out.push({
      date,
      targetQty,
      soldQty,
      dayShiftSold,
      nightShiftSold,
      dayShiftTarget,
      nightShiftTarget,
      pct,
      status,
      hasRecord,
      products,
    });
  }

  return out;
}
