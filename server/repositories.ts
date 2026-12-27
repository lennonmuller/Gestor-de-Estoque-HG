import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  AppSnapshot,
  AuditLogEntry,
  DailySalesLog,
  ExpiryCheckRunRecord,
  InterStoreTransfer,
  InventoryLossRecord,
  JuiceLot,
  LoanRecord,
  LossReason,
  LotStatus,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  RolePermissionsConfig,
  StoreNotification,
  StoreUnit,
  TenantStatus,
  TransferStatus,
} from '../src/domain/types';
import { DEFAULT_ROLE_PERMISSIONS, getStoreUnitById } from './auth';
import { getTenantSetting } from './db';

export function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomBytes(3).toString('hex')}`;
}

export function createNotification(
  db: DatabaseSync,
  params: {
    tenantId: string;
    type: string;
    title: string;
    message: string;
    relatedEntityId?: string | null;
  }
): void {
  db.prepare(
    `INSERT INTO notifications (id, tenant_id, type, title, message, related_entity_id, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    newId('NTF'),
    params.tenantId,
    params.type,
    params.title,
    params.message,
    params.relatedEntityId ?? null,
    new Date().toISOString()
  );
}

export function listStoreUnits(db: DatabaseSync): StoreUnit[] {
  const rows = db
    .prepare(
      `SELECT id, slug, name, city, location, internal_code, contact_email, contact_phone,
              status, timezone, is_demo, is_primary, active
       FROM stores ORDER BY name ASC`
    )
    .all() as Array<{
    id: string;
    slug: string | null;
    name: string;
    city: string;
    location: string;
    internal_code: string;
    contact_email: string;
    contact_phone: string;
    status: TenantStatus;
    timezone: string | null;
    is_demo: number;
    is_primary: number;
    active: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    city: r.city || r.location || '',
    location: r.location || r.city || '',
    internalCode: r.internal_code || r.id.toUpperCase().slice(0, 10),
    contactEmail: r.contact_email || '',
    contactPhone: r.contact_phone || '',
    status: r.status === 'inactive' || !r.active ? 'inactive' : 'active',
    timezone: r.timezone || 'Europe/Lisbon',
    isDemo: Boolean(r.is_demo),
    isPrimary: Boolean(r.is_primary),
    active: r.status === 'active' && Boolean(r.active),
  }));
}

export function readTenantTransfers(db: DatabaseSync, tenantId: string): InterStoreTransfer[] {
  const rows = db
    .prepare(
      `SELECT t.*, o.name as origin_name, d.name as dest_name
       FROM inter_store_transfers t
       JOIN stores o ON o.id = t.origin_tenant_id
       JOIN stores d ON d.id = t.destination_tenant_id
       WHERE t.origin_tenant_id = ? OR t.destination_tenant_id = ?
       ORDER BY t.created_at DESC`
    )
    .all(tenantId, tenantId) as Array<{
    id: string;
    transfer_code: string;
    origin_tenant_id: string;
    origin_name: string;
    destination_tenant_id: string;
    dest_name: string;
    origin_flavor_id: string;
    destination_flavor_id: string | null;
    flavor_name_snapshot: string;
    category_name_snapshot: string;
    source_lot_id: string | null;
    destination_lot_id: string | null;
    expiry_date: string;
    qty_requested: number;
    qty_sent: number;
    qty_received: number;
    qty_returned: number;
    status: TransferStatus;
    reason: string;
    notes: string;
    created_by_user_id: string;
    confirmed_by_user_id: string | null;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    transferCode: r.transfer_code,
    originTenantId: r.origin_tenant_id,
    originTenantName: r.origin_name,
    destinationTenantId: r.destination_tenant_id,
    destinationTenantName: r.dest_name,
    directionForActiveTenant: r.origin_tenant_id === tenantId ? 'outgoing' : 'incoming',
    originFlavorId: r.origin_flavor_id,
    destinationFlavorId: r.destination_flavor_id,
    flavorNameSnapshot: r.flavor_name_snapshot,
    categoryNameSnapshot: r.category_name_snapshot,
    sourceLotId: r.source_lot_id,
    destinationLotId: r.destination_lot_id,
    expiryDate: r.expiry_date,
    qtyRequested: r.qty_requested,
    qtySent: r.qty_sent,
    qtyReceived: r.qty_received,
    qtyReturned: r.qty_returned,
    status: r.status,
    reason: r.reason,
    notes: r.notes,
    createdByUserId: r.created_by_user_id,
    confirmedByUserId: r.confirmed_by_user_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function readTenantNotifications(db: DatabaseSync, tenantId: string): StoreNotification[] {
  const rows = db
    .prepare(
      `SELECT id, type, title, message, related_entity_id, read_at, created_at
       FROM notifications WHERE tenant_id = ?
       ORDER BY created_at DESC LIMIT 50`
    )
    .all(tenantId) as Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    related_entity_id: string | null;
    read_at: string | null;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    message: r.message,
    relatedEntityId: r.related_entity_id,
    readAt: r.read_at,
    createdAt: r.created_at,
  }));
}

export function readTenantSnapshot(db: DatabaseSync, tenantId: string): AppSnapshot {
  const activeTenant = getStoreUnitById(db, tenantId);
  if (!activeTenant) {
    throw new Error('Unidade não encontrada.');
  }

  // Only expose directory metadata (name/location/code) of active stores — NEVER their operational data
  const stores = listStoreUnits(db).map((s) => ({
    ...s,
    isPrimary: s.id === tenantId,
  }));

  const categories = (
    db
      .prepare(
        'SELECT id, name, sort_order, active FROM categories WHERE tenant_id = ? ORDER BY sort_order ASC, name ASC'
      )
      .all(tenantId) as Array<{
      id: string;
      name: string;
      sort_order: number;
      active: number;
    }>
  ).map<ProductCategory>((r) => ({
    id: r.id,
    name: r.name,
    sortOrder: r.sort_order,
    active: Boolean(r.active),
  }));

  const flavors = (
    db
      .prepare(
        'SELECT id, category_id, name, selling_price, daily_capacity, active FROM flavors WHERE tenant_id = ? ORDER BY name ASC'
      )
      .all(tenantId) as Array<{
      id: string;
      category_id: string;
      name: string;
      selling_price: number | null;
      daily_capacity: number;
      active: number;
    }>
  ).map<ProductFlavor>((r) => ({
    id: r.id,
    categoryId: r.category_id,
    name: r.name,
    sellingPrice: r.selling_price,
    dailyCapacity: r.daily_capacity,
    active: Boolean(r.active),
  }));

  const lots = (
    db
      .prepare(
        `SELECT id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
                origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost,
                notes, status, qty_expired_written_off, expired_at, is_demo, created_at
         FROM lots WHERE store_id = ? ORDER BY expiry_date ASC, created_at ASC`
      )
      .all(tenantId) as Array<{
      id: string;
      store_id: string;
      flavor_id: string;
      qty_initial: number;
      qty_remaining: number;
      entry_date: string;
      expiry_date: string;
      origin_type: JuiceLot['originType'];
      origin_store_id: string | null;
      origin_transfer_id: string | null;
      total_cost: number | null;
      unit_cost: number | null;
      notes: string;
      status: LotStatus | null;
      qty_expired_written_off: number | null;
      expired_at: string | null;
      is_demo: number;
      created_at: string;
    }>
  ).map<JuiceLot>((r) => ({
    id: r.id,
    storeId: r.store_id,
    flavorId: r.flavor_id,
    qtyInitial: r.qty_initial,
    qtyRemaining: r.qty_remaining,
    entryDate: r.entry_date,
    expiryDate: r.expiry_date,
    originType: r.origin_type,
    originStoreId: r.origin_store_id,
    originTransferId: r.origin_transfer_id,
    totalCost: r.total_cost,
    unitCost: r.unit_cost,
    notes: r.notes,
    status: r.status || (r.qty_remaining === 0 ? 'depleted' : 'active'),
    qtyExpiredWrittenOff: r.qty_expired_written_off ?? 0,
    expiredAt: r.expired_at ?? null,
    isDemo: Boolean(r.is_demo),
    createdAt: r.created_at,
  }));

  const loans = (
    db
      .prepare(
        `SELECT id, direction, partner_store_id, partner_tenant_id, transfer_id, flavor_id, lot_id,
                expiry_date, qty_total, qty_returned, loan_date, status, notes, is_demo, created_at
         FROM loans WHERE tenant_id = ? ORDER BY loan_date DESC, created_at DESC`
      )
      .all(tenantId) as Array<{
      id: string;
      direction: LoanRecord['direction'];
      partner_store_id: string;
      partner_tenant_id: string | null;
      transfer_id: string | null;
      flavor_id: string;
      lot_id: string | null;
      expiry_date: string;
      qty_total: number;
      qty_returned: number;
      loan_date: string;
      status: LoanRecord['status'];
      notes: string;
      is_demo: number;
      created_at: string;
    }>
  ).map<LoanRecord>((r) => ({
    id: r.id,
    direction: r.direction,
    partnerStoreId: r.partner_store_id,
    partnerTenantId: r.partner_tenant_id,
    transferId: r.transfer_id,
    flavorId: r.flavor_id,
    lotId: r.lot_id,
    expiryDate: r.expiry_date,
    qtyTotal: r.qty_total,
    qtyReturned: r.qty_returned,
    loanDate: r.loan_date,
    status: r.status,
    notes: r.notes,
    isDemo: Boolean(r.is_demo),
    createdAt: r.created_at,
  }));

  const salesLogs = (
    db
      .prepare(
        `SELECT id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
                target_at_close, notes, is_demo, updated_at
         FROM daily_sales_logs WHERE tenant_id = ? ORDER BY sale_date DESC, flavor_id ASC`
      )
      .all(tenantId) as Array<{
      id: string;
      sale_date: string;
      flavor_id: string;
      qty_sold: number;
      qty_day_shift: number;
      qty_night_shift: number;
      target_at_close: number | null;
      notes: string;
      is_demo: number;
      updated_at: string;
    }>
  ).map<DailySalesLog>((r) => ({
    id: r.id,
    saleDate: r.sale_date,
    flavorId: r.flavor_id,
    qtySold: r.qty_sold,
    qtyDayShift: r.qty_day_shift,
    qtyNightShift: r.qty_night_shift,
    targetAtClose: r.target_at_close,
    notes: r.notes,
    isDemo: Boolean(r.is_demo),
    updatedAt: r.updated_at,
  }));

  const operations = (
    db
      .prepare(
        `SELECT id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
                related_op_id, actor_user_id, notes, is_demo
         FROM operations_log WHERE tenant_id = ? ORDER BY timestamp DESC`
      )
      .all(tenantId) as Array<{
      id: string;
      timestamp: string;
      type: OperationRecord['type'];
      flavor_id: string;
      lot_id: string | null;
      qty_delta: number;
      origin_or_dest: string;
      related_op_id: string | null;
      actor_user_id: string | null;
      notes: string;
      is_demo: number;
    }>
  ).map<OperationRecord>((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    type: r.type,
    flavorId: r.flavor_id,
    lotId: r.lot_id,
    qtyDelta: r.qty_delta,
    originOrDest: r.origin_or_dest,
    relatedOpId: r.related_op_id,
    actorUserId: r.actor_user_id,
    notes: r.notes,
    isDemo: Boolean(r.is_demo),
  }));

  const storedConfig = getTenantSetting<Partial<AppSettings>>(db, tenantId, 'config', {});
  const rolePermissions: RolePermissionsConfig = {
    ...DEFAULT_ROLE_PERMISSIONS,
    ...getTenantSetting<Partial<RolePermissionsConfig>>(db, tenantId, 'role_permissions', {}),
  };

  const losses = (
    db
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
    }>
  ).map<InventoryLossRecord>((r) => ({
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

  const lastRunRow = db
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

  const lastExpiryCheck: ExpiryCheckRunRecord | null = lastRunRow
    ? {
        id: lastRunRow.id,
        tenantId: lastRunRow.tenant_id,
        checkedDate: lastRunRow.checked_date,
        status: lastRunRow.status,
        lotsProcessed: lastRunRow.lots_processed,
        unitsWrittenOff: lastRunRow.units_written_off,
        errorMessage: lastRunRow.error_message,
        startedAt: lastRunRow.started_at,
        finishedAt: lastRunRow.finished_at,
      }
    : null;

  const settings: AppSettings = {
    primaryStoreId: tenantId,
    storeName: activeTenant.name,
    storeLocation: activeTenant.location,
    storeInternalCode: activeTenant.internalCode,
    storeContactEmail: activeTenant.contactEmail,
    storeContactPhone: activeTenant.contactPhone,
    timezone: activeTenant.timezone || 'Europe/Lisbon',
    shiftSplitDayPct: Number(storedConfig.shiftSplitDayPct ?? 60),
    shiftSplitNightPct: Number(storedConfig.shiftSplitNightPct ?? 40),
    shiftHoursLabel:
      typeof storedConfig.shiftHoursLabel === 'string' && storedConfig.shiftHoursLabel.trim()
        ? storedConfig.shiftHoursLabel
        : 'Diurno 08:00–16:00 · Noturno 16:00–23:00',
    alertThresholds: {
      criticalDays: Number(storedConfig.alertThresholds?.criticalDays ?? 1),
      warningDays: Number(storedConfig.alertThresholds?.warningDays ?? 3),
      attentionDays: Number(storedConfig.alertThresholds?.attentionDays ?? 7),
    },
    rolePermissions,
    authEnabled: true,
  };

  const transfers = readTenantTransfers(db, tenantId);
  const notifications = readTenantNotifications(db, tenantId);

  return {
    activeTenant,
    stores,
    categories,
    flavors,
    lots,
    loans,
    salesLogs,
    operations,
    losses,
    lastExpiryCheck,
    transfers,
    notifications,
    settings,
  };
}

export function listAuditLogs(
  db: DatabaseSync,
  tenantId: string | null,
  limit = 100
): AuditLogEntry[] {
  const rows = tenantId
    ? (db
        .prepare(
          `SELECT id, tenant_id, actor_user_id, action, resource_type, resource_id, reason, metadata_json, created_at
           FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`
        )
        .all(tenantId, limit) as Array<{
        id: string;
        tenant_id: string | null;
        actor_user_id: string | null;
        action: string;
        resource_type: string;
        resource_id: string | null;
        reason: string;
        metadata_json: string;
        created_at: string;
      }>)
    : (db
        .prepare(
          `SELECT id, tenant_id, actor_user_id, action, resource_type, resource_id, reason, metadata_json, created_at
           FROM audit_logs ORDER BY created_at DESC LIMIT ?`
        )
        .all(limit) as Array<{
        id: string;
        tenant_id: string | null;
        actor_user_id: string | null;
        action: string;
        resource_type: string;
        resource_id: string | null;
        reason: string;
        metadata_json: string;
        created_at: string;
      }>);

  return rows.map((r) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(r.metadata_json || '{}');
    } catch {
      metadata = {};
    }
    return {
      id: r.id,
      tenantId: r.tenant_id,
      actorUserId: r.actor_user_id,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      reason: r.reason,
      metadata,
      createdAt: r.created_at,
    };
  });
}

export function assertFlavorBelongsToTenant(
  db: DatabaseSync,
  tenantId: string,
  flavorId: string
): { id: string; name: string; category_id: string; category_name: string } | null {
  const row = db
    .prepare(
      `SELECT f.id, f.name, f.category_id, c.name as category_name
       FROM flavors f
       JOIN categories c ON c.id = f.category_id
       WHERE f.id = ? AND f.tenant_id = ?`
    )
    .get(flavorId, tenantId) as
    | { id: string; name: string; category_id: string; category_name: string }
    | undefined;
  return row || null;
}

export function assertLotBelongsToTenant(
  db: DatabaseSync,
  tenantId: string,
  lotId: string
): {
  id: string;
  flavor_id: string;
  qty_remaining: number;
  expiry_date: string;
  entry_date: string;
  unit_cost: number | null;
  status: LotStatus;
  is_demo: number;
} | null {
  const row = db
    .prepare(
      `SELECT id, flavor_id, qty_remaining, expiry_date, entry_date, unit_cost, status, is_demo
       FROM lots WHERE id = ? AND store_id = ?`
    )
    .get(lotId, tenantId) as
    | {
        id: string;
        flavor_id: string;
        qty_remaining: number;
        expiry_date: string;
        entry_date: string;
        unit_cost: number | null;
        status: LotStatus | null;
        is_demo: number;
      }
    | undefined;
  if (!row) return null;
  return {
    ...row,
    status: row.status || (row.qty_remaining === 0 ? 'depleted' : 'active'),
  };
}

export function generateTransferCode(db: DatabaseSync): string {
  const year = new Date().getFullYear();
  const count = (
    db
      .prepare('SELECT COUNT(*) as c FROM inter_store_transfers WHERE transfer_code LIKE ?')
      .get(`TRF-${year}-%`) as { c: number }
  ).c;
  const seq = String(count + 1).padStart(4, '0');
  const suffix = randomBytes(1).toString('hex').toUpperCase();
  return `TRF-${year}-${seq}-${suffix}`;
}
