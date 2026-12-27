import type { DatabaseSync } from 'node:sqlite';
import { normalizeStoreTimezone, todayIsoInTimezone } from '../src/domain/fefo';
import type {
  ExpiryCheckRunRecord,
  InventoryLossRecord,
  LossReason,
} from '../src/domain/types';
import { auditLog } from './auth';
import { createNotification, newId } from './repositories';

export interface ExpiryWriteOffSummary {
  tenantId: string;
  checkedDate: string;
  timezone: string;
  lotsProcessed: number;
  unitsWrittenOff: number;
  lossIds: string[];
  status: 'success' | 'failed';
  errorMessage: string | null;
}

const VALID_LOSS_REASONS: LossReason[] = [
  'expiry',
  'damage',
  'operational',
  'stock_adjustment',
  'other',
];

export function isValidLossReason(reason: unknown): reason is LossReason {
  return typeof reason === 'string' && VALID_LOSS_REASONS.includes(reason as LossReason);
}

export function getStoreTimezone(db: DatabaseSync, tenantId: string): string {
  const row = db
    .prepare('SELECT timezone FROM stores WHERE id = ?')
    .get(tenantId) as { timezone?: string | null } | undefined;
  return normalizeStoreTimezone(row?.timezone);
}

export function readTenantLosses(db: DatabaseSync, tenantId: string): InventoryLossRecord[] {
  const rows = db
    .prepare(
      `SELECT id, tenant_id, lot_id, category_id, category_name_snapshot, flavor_id,
              flavor_name_snapshot, qty_lost, expiry_date, write_off_date, reason, source,
              unit_cost, total_estimated_loss, notes, status, reversed_at,
              reversed_by_user_id, reversal_reason, actor_user_id, related_op_id,
              is_demo, created_at
       FROM inventory_losses
       WHERE tenant_id = ?
       ORDER BY write_off_date DESC, created_at DESC`
    )
    .all(tenantId) as Array<{
    id: string;
    tenant_id: string;
    lot_id: string;
    category_id: string | null;
    category_name_snapshot: string;
    flavor_id: string | null;
    flavor_name_snapshot: string;
    qty_lost: number;
    expiry_date: string;
    write_off_date: string;
    reason: LossReason;
    source: 'auto_expiry' | 'manual';
    unit_cost: number | null;
    total_estimated_loss: number | null;
    notes: string;
    status: 'active' | 'reversed';
    reversed_at: string | null;
    reversed_by_user_id: string | null;
    reversal_reason: string | null;
    actor_user_id: string | null;
    related_op_id: string | null;
    is_demo: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    lotId: r.lot_id,
    categoryId: r.category_id,
    categoryNameSnapshot: r.category_name_snapshot,
    flavorId: r.flavor_id,
    flavorNameSnapshot: r.flavor_name_snapshot,
    qtyLost: r.qty_lost,
    expiryDate: r.expiry_date,
    writeOffDate: r.write_off_date,
    reason: r.reason,
    source: r.source,
    unitCost: r.unit_cost,
    totalEstimatedLoss: r.total_estimated_loss,
    notes: r.notes,
    status: r.status,
    reversedAt: r.reversed_at,
    reversedByUserId: r.reversed_by_user_id,
    reversalReason: r.reversal_reason,
    actorUserId: r.actor_user_id,
    relatedOpId: r.related_op_id,
    isDemo: Boolean(r.is_demo),
    createdAt: r.created_at,
  }));
}

export function getLastExpiryCheckRun(
  db: DatabaseSync,
  tenantId: string
): ExpiryCheckRunRecord | null {
  const r = db
    .prepare(
      `SELECT id, tenant_id, checked_date, status, lots_processed, units_written_off,
              error_message, started_at, finished_at
       FROM expiry_check_runs
       WHERE tenant_id = ?
       ORDER BY started_at DESC
       LIMIT 1`
    )
    .get(tenantId) as
    | {
        id: string;
        tenant_id: string;
        checked_date: string;
        status: 'success' | 'failed';
        lots_processed: number;
        units_written_off: number;
        error_message: string | null;
        started_at: string;
        finished_at: string;
      }
    | undefined;

  if (!r) return null;
  return {
    id: r.id,
    tenantId: r.tenant_id,
    checkedDate: r.checked_date,
    status: r.status,
    lotsProcessed: r.lots_processed,
    unitsWrittenOff: r.units_written_off,
    errorMessage: r.error_message,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

/**
 * Idempotent, transactional automatic expiry write-off for a single tenant.
 * Uses the store's configured IANA timezone so expiry dates never shift across zones.
 * Deducts ONLY qty_remaining, never double-counting sold, transferred, or returned units.
 * Preserves unit_cost = null when missing (never invents costs or uses retail price).
 */
export function runExpiryWriteOffForTenant(
  db: DatabaseSync,
  tenantId: string,
  options?: {
    refDateOverride?: string;
    actorUserId?: string | null;
    trigger?: string;
  }
): ExpiryWriteOffSummary {
  const startedAt = new Date().toISOString();
  const timezone = getStoreTimezone(db, tenantId);
  const checkedDate =
    options?.refDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(options.refDateOverride)
      ? options.refDateOverride
      : todayIsoInTimezone(timezone);
  const actorUserId = options?.actorUserId ?? null;
  const trigger = options?.trigger || 'auto';

  let lotsProcessed = 0;
  let unitsWrittenOff = 0;
  const lossIds: string[] = [];

  try {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const expiredLots = db
        .prepare(
          `SELECT l.id, l.flavor_id, l.qty_remaining, l.expiry_date, l.unit_cost, l.is_demo,
                  f.name as flavor_name, f.category_id, c.name as category_name
           FROM lots l
           LEFT JOIN flavors f ON f.id = l.flavor_id
           LEFT JOIN categories c ON c.id = f.category_id
           WHERE l.store_id = ?
             AND l.qty_remaining > 0
             AND l.expiry_date < ?
             AND (l.status IS NULL OR l.status = 'active')
           ORDER BY l.expiry_date ASC, l.id ASC`
        )
        .all(tenantId, checkedDate) as Array<{
        id: string;
        flavor_id: string;
        qty_remaining: number;
        expiry_date: string;
        unit_cost: number | null;
        is_demo: number;
        flavor_name: string | null;
        category_id: string | null;
        category_name: string | null;
      }>;

      const nowIso = new Date().toISOString();

      for (const lot of expiredLots) {
        // Double-check no active automatic expiry write-off already exists for this lot
        const existing = db
          .prepare(
            `SELECT id FROM inventory_losses
             WHERE lot_id = ? AND source = 'auto_expiry' AND status = 'active'
             LIMIT 1`
          )
          .get(lot.id) as { id: string } | undefined;

        if (existing) {
          // Ensure lot is marked expired_closed with zero remaining
          db.prepare(
            `UPDATE lots
             SET qty_remaining = 0, status = 'expired_closed', expired_at = COALESCE(expired_at, ?)
             WHERE id = ? AND store_id = ?`
          ).run(nowIso, lot.id, tenantId);
          continue;
        }

        const qtyLost = lot.qty_remaining;
        const unitCost =
          lot.unit_cost !== null && lot.unit_cost !== undefined && Number.isFinite(lot.unit_cost)
            ? Number(lot.unit_cost)
            : null;
        const totalEstimatedLoss =
          unitCost !== null ? Number((unitCost * qtyLost).toFixed(2)) : null;

        const lossId = newId('PERDA');
        const opId = newId('OP-VENC');
        const flavorName = lot.flavor_name || lot.flavor_id;
        const catName = lot.category_name || '';
        const notes = `Baixa automática por vencimento (validade ${lot.expiry_date}, origem: ${trigger}).`;

        // Atomically close lot and zero remaining available stock
        db.prepare(
          `UPDATE lots
           SET qty_remaining = 0,
               qty_expired_written_off = qty_expired_written_off + ?,
               status = 'expired_closed',
               expired_at = ?
           WHERE id = ? AND store_id = ? AND qty_remaining = ?`
        ).run(qtyLost, nowIso, lot.id, tenantId, qtyLost);

        db.prepare(
          `INSERT INTO inventory_losses (
            id, tenant_id, lot_id, category_id, category_name_snapshot, flavor_id,
            flavor_name_snapshot, qty_lost, expiry_date, write_off_date, reason, source,
            unit_cost, total_estimated_loss, notes, status, reversed_at,
            reversed_by_user_id, reversal_reason, actor_user_id, related_op_id,
            is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'expiry', 'auto_expiry', ?, ?, ?, 'active', NULL, NULL, NULL, ?, ?, ?, ?)`
        ).run(
          lossId,
          tenantId,
          lot.id,
          lot.category_id,
          catName,
          lot.flavor_id,
          flavorName,
          qtyLost,
          lot.expiry_date,
          checkedDate,
          unitCost,
          totalEstimatedLoss,
          notes,
          actorUserId,
          opId,
          lot.is_demo ? 1 : 0,
          nowIso
        );

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'expiry_writeoff', ?, ?, ?, 'Baixa Automática (Vencimento)', ?, ?, ?, ?)`
        ).run(
          opId,
          tenantId,
          nowIso,
          lot.flavor_id,
          lot.id,
          -qtyLost,
          lossId,
          actorUserId,
          notes,
          lot.is_demo ? 1 : 0
        );

        createNotification(db, {
          tenantId,
          type: 'expiry_writeoff',
          title: `Baixa automática: ${qtyLost} un. vencidas`,
          message: `Lote ${lot.id} (${catName ? `${catName} · ` : ''}${flavorName}) venceu em ${lot.expiry_date} e foi encerrado automaticamente.`,
          relatedEntityId: lossId,
        });

        auditLog(db, {
          tenantId,
          actorUserId,
          action: 'auto_expiry_writeoff',
          resourceType: 'inventory_loss',
          resourceId: lossId,
          reason: `Vencimento automático do lote ${lot.id}`,
          metadata: {
            lotId: lot.id,
            qtyLost,
            expiryDate: lot.expiry_date,
            writeOffDate: checkedDate,
            unitCost,
            totalEstimatedLoss,
            trigger,
          },
        });

        lotsProcessed += 1;
        unitsWrittenOff += qtyLost;
        lossIds.push(lossId);
      }

      const finishedAt = new Date().toISOString();
      db.prepare(
        `INSERT INTO expiry_check_runs (
          id, tenant_id, checked_date, status, lots_processed, units_written_off,
          error_message, started_at, finished_at
        ) VALUES (?, ?, ?, 'success', ?, ?, NULL, ?, ?)`
      ).run(
        newId('EXP'),
        tenantId,
        checkedDate,
        lotsProcessed,
        unitsWrittenOff,
        startedAt,
        finishedAt
      );

      db.exec('COMMIT;');
    } catch (innerErr) {
      db.exec('ROLLBACK;');
      throw innerErr;
    }

    return {
      tenantId,
      checkedDate,
      timezone,
      lotsProcessed,
      unitsWrittenOff,
      lossIds,
      status: 'success',
      errorMessage: null,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const finishedAt = new Date().toISOString();
    try {
      db.prepare(
        `INSERT INTO expiry_check_runs (
          id, tenant_id, checked_date, status, lots_processed, units_written_off,
          error_message, started_at, finished_at
        ) VALUES (?, ?, ?, 'failed', 0, 0, ?, ?, ?)`
      ).run(
        newId('EXP'),
        tenantId,
        checkedDate,
        errorMessage.slice(0, 500),
        startedAt,
        finishedAt
      );
    } catch {
      // ignore secondary log error
    }
    console.error(`[Expiry Check] Falha na loja ${tenantId}:`, errorMessage);
    return {
      tenantId,
      checkedDate,
      timezone,
      lotsProcessed: 0,
      unitsWrittenOff: 0,
      lossIds: [],
      status: 'failed',
      errorMessage,
    };
  }
}

export function runExpiryWriteOffAllTenants(
  db: DatabaseSync,
  trigger = 'scheduler'
): ExpiryWriteOffSummary[] {
  const stores = db
    .prepare("SELECT id FROM stores WHERE status = 'active' AND active = 1 ORDER BY id ASC")
    .all() as Array<{ id: string }>;

  const results: ExpiryWriteOffSummary[] = [];
  for (const s of stores) {
    results.push(runExpiryWriteOffForTenant(db, s.id, { trigger }));
  }
  return results;
}

/**
 * Starts a periodic background expiry verifier (runs immediately on startup, then every hour
 * so per-store timezone rollovers are caught automatically without requiring manual login).
 * Calls timer.unref() so test processes exit cleanly.
 */
export function startExpiryScheduler(db: DatabaseSync, intervalMs = 60 * 60 * 1000): () => void {
  const runSafe = (trigger: string) => {
    try {
      const summaries = runExpiryWriteOffAllTenants(db, trigger);
      const totalUnits = summaries.reduce((s, r) => s + r.unitsWrittenOff, 0);
      const totalLots = summaries.reduce((s, r) => s + r.lotsProcessed, 0);
      if (totalLots > 0) {
        console.log(
          `[Expiry Scheduler] (${trigger}) ${totalLots} lote(s) encerrado(s), ${totalUnits} un. baixada(s) por vencimento.`
        );
      }
    } catch (err) {
      console.error('[Expiry Scheduler] Erro inesperado:', err);
    }
  };

  runSafe('startup');
  const timer = setInterval(() => runSafe('scheduled_hourly'), intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return () => clearInterval(timer);
}
