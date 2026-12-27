import { diffDays, isLotExpired } from './fefo';
import type {
  AlertItem,
  AlertSeverity,
  AppSettings,
  JuiceLot,
  LoanRecord,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
} from './types';

export function computeAlerts(params: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
}): AlertItem[] {
  const { categories, flavors, lots, loans, targets, settings, refDate } = params;
  const alerts: AlertItem[] = [];

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const flavorMap = new Map(flavors.map((f) => [f.id, f]));
  const { criticalDays, warningDays, attentionDays } = settings.alertThresholds;

  // 1. RED: Expired products still in physical stock
  for (const lot of lots) {
    if (lot.qtyRemaining > 0 && isLotExpired(lot, refDate)) {
      const fl = flavorMap.get(lot.flavorId);
      const catName = fl ? catMap.get(fl.categoryId) ?? '' : '';
      alerts.push({
        id: `expired_${lot.id}`,
        severity: 'red',
        title: `Lote vencido: ${catName} · ${fl?.name ?? lot.flavorId}`,
        detail: `${lot.qtyRemaining} un. no lote ${lot.id} venceram em ${lot.expiryDate}. Removidas da disponibilidade para venda.`,
        flavorId: lot.flavorId,
        lotId: lot.id,
        actionHint: 'Registar baixa ou conferir desperdício',
      });
    }
  }

  // 2. RED / ORANGE / YELLOW: Approaching expiry lots
  for (const lot of lots) {
    if (lot.qtyRemaining <= 0 || isLotExpired(lot, refDate)) continue;
    const daysLeft = diffDays(refDate, lot.expiryDate);
    const fl = flavorMap.get(lot.flavorId);
    const catName = fl ? catMap.get(fl.categoryId) ?? '' : '';

    if (daysLeft <= criticalDays) {
      alerts.push({
        id: `crit_${lot.id}`,
        severity: 'orange',
        title: `Validade crítica (${daysLeft === 0 ? 'hoje' : `${daysLeft} dia`}): ${catName} · ${fl?.name ?? lot.flavorId}`,
        detail: `Lote ${lot.id} com ${lot.qtyRemaining} un. vence em ${lot.expiryDate}. Prioridade máxima FEFO.`,
        flavorId: lot.flavorId,
        lotId: lot.id,
        actionHint: 'Priorizar venda hoje ou transferir',
      });
    } else if (daysLeft <= warningDays) {
      alerts.push({
        id: `warn_${lot.id}`,
        severity: 'orange',
        title: `Vence em ${daysLeft} dias: ${catName} · ${fl?.name ?? lot.flavorId}`,
        detail: `Lote ${lot.id} com ${lot.qtyRemaining} un. (validade ${lot.expiryDate}).`,
        flavorId: lot.flavorId,
        lotId: lot.id,
      });
    } else if (daysLeft <= attentionDays) {
      alerts.push({
        id: `att_${lot.id}`,
        severity: 'yellow',
        title: `Atenção de validade (${daysLeft} dias): ${fl?.name ?? lot.flavorId}`,
        detail: `Lote ${lot.id} com ${lot.qtyRemaining} un. expira em ${lot.expiryDate}.`,
        flavorId: lot.flavorId,
        lotId: lot.id,
      });
    }
  }

  // 3. ORANGE / RED: Targets impossible on current capacity or unmet
  for (const t of targets) {
    if (t.transferRecommended && t.transferReason) {
      alerts.push({
        id: `transfer_${t.flavorId}`,
        severity: 'red',
        title: `Risco de desperdício: ${t.categoryName} · ${t.flavorName}`,
        detail: t.transferReason,
        flavorId: t.flavorId,
        actionHint: 'Avaliar transferência para outra loja',
      });
    } else if (t.availableQty === 0) {
      alerts.push({
        id: `empty_${t.flavorId}`,
        severity: 'yellow',
        title: `Sem estoque disponível: ${t.categoryName} · ${t.flavorName}`,
        detail: 'Zero unidades válidas em loja. Avaliar reposição por compra ou empréstimo.',
        flavorId: t.flavorId,
        actionHint: 'Registar nova entrada',
      });
    }
  }

  // 4. YELLOW: Open inter-store loans awaiting return
  const pendingLoans = loans.filter((l) => l.status !== 'settled' && l.qtyTotal > l.qtyReturned);
  if (pendingLoans.length > 0) {
    const owedByUs = pendingLoans
      .filter((l) => l.direction === 'owed_by_us')
      .reduce((s, l) => s + (l.qtyTotal - l.qtyReturned), 0);
    const owedToUs = pendingLoans
      .filter((l) => l.direction === 'owed_to_us')
      .reduce((s, l) => s + (l.qtyTotal - l.qtyReturned), 0);

    if (owedByUs > 0 || owedToUs > 0) {
      alerts.push({
        id: 'loans_pending',
        severity: 'yellow',
        title: 'Empréstimos entre lojas pendentes',
        detail: `Devemos ${owedByUs} un. a outras unidades · Devem-nos ${owedToUs} un.`,
        actionHint: 'Gerir devoluções',
      });
    }
  }

  // 5. GREEN: Met targets or healthy status
  const totalTarget = targets.reduce((s, t) => s + t.dailyTarget, 0);
  const totalSoldToday = targets.reduce((s, t) => s + t.soldToday, 0);
  if (totalTarget > 0 && totalSoldToday >= totalTarget) {
    alerts.push({
      id: 'target_met_today',
      severity: 'green',
      title: 'Meta diária geral cumprida',
      detail: `${totalSoldToday} un. vendidas hoje contra meta prevista de ${totalTarget} un.`,
    });
  }
  const hasExpiredPending = alerts.some((a) => a.id.startsWith('expired_'));
  if (!hasExpiredPending && !alerts.some((a) => a.severity === 'green')) {
    alerts.push({
      id: 'no_pending_expiry',
      severity: 'green',
      title: 'Sem baixas de validade pendentes',
      detail: 'Todos os lotes vencidos foram regularizados automaticamente e não há vencidos disponíveis para venda.',
    });
  }

  const order: Record<AlertSeverity, number> = { red: 0, orange: 1, yellow: 2, green: 3 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
}
