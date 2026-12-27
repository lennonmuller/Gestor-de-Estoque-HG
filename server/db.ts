import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export const MULTITENANT_MIGRATION_ID = '20261226_001_multitenant_rbac_transfers';
export const LOSSES_MIGRATION_ID = '20261226_002_losses_expiry_automation';

export interface MigrationVerificationReport {
  migrated: boolean;
  backupPath: string | null;
  primaryTenantId: string | null;
  before: MigrationTotals | null;
  after: MigrationTotals | null;
}

export interface MigrationTotals {
  lotsCount: number;
  lotsQtyRemaining: number;
  salesCount: number;
  salesQtySold: number;
  loansCount: number;
  loansQtyTotal: number;
  operationsCount: number;
  categoriesCount: number;
  flavorsCount: number;
}

let lastMigrationReport: MigrationVerificationReport = {
  migrated: false,
  backupPath: null,
  primaryTenantId: null,
  before: null,
  after: null,
};

export function getLastMigrationReport(): MigrationVerificationReport {
  return lastMigrationReport;
}

export function getDbPath(): string {
  const configured = process.env.DB_PATH || './data/sumos.db';
  return resolve(process.cwd(), configured);
}

function tableExists(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name: string } | undefined;
  return Boolean(row);
}

function getTableColumns(db: DatabaseSync, tableName: string): string[] {
  if (!tableExists(db, tableName)) return [];
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function computeTotals(db: DatabaseSync): MigrationTotals {
  const lots = db
    .prepare('SELECT COUNT(*) as c, COALESCE(SUM(qty_remaining), 0) as s FROM lots')
    .get() as { c: number; s: number };
  const sales = db
    .prepare('SELECT COUNT(*) as c, COALESCE(SUM(qty_sold), 0) as s FROM daily_sales_logs')
    .get() as { c: number; s: number };
  const loans = db
    .prepare('SELECT COUNT(*) as c, COALESCE(SUM(qty_total), 0) as s FROM loans')
    .get() as { c: number; s: number };
  const ops = db.prepare('SELECT COUNT(*) as c FROM operations_log').get() as { c: number };
  const cats = db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number };
  const flavors = db.prepare('SELECT COUNT(*) as c FROM flavors').get() as { c: number };

  return {
    lotsCount: lots.c,
    lotsQtyRemaining: lots.s,
    salesCount: sales.c,
    salesQtySold: sales.s,
    loansCount: loans.c,
    loansQtyTotal: loans.s,
    operationsCount: ops.c,
    categoriesCount: cats.c,
    flavorsCount: flavors.c,
  };
}

function createBackupFile(db: DatabaseSync, dbPath: string, suffix: string): string | null {
  if (dbPath === ':memory:' || !existsSync(dbPath)) {
    return null;
  }
  const backupsDir = resolve(dirname(dbPath), 'backups');
  mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = resolve(backupsDir, `sumos-${suffix}-${stamp}.db.bak`);
  const escaped = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  return backupPath;
}

function createV2Tables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stores (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      internal_code TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      is_primary INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      timezone TEXT NOT NULL DEFAULT 'Europe/Lisbon',
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      is_platform_admin INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_memberships (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('admin', 'manager', 'operator', 'readonly')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'revoked')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, tenant_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      active_tenant_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
      support_tenant_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
      support_reason TEXT,
      support_expires_at TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE,
      role TEXT NOT NULL CHECK(role IN ('admin', 'manager', 'operator', 'readonly')),
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'revoked', 'expired')),
      invited_by_user_id TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by_user_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      window_started_at TEXT NOT NULL,
      locked_until TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
      actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      reason TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenant_settings (
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (tenant_id, key)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(tenant_id, name)
    );

    CREATE TABLE IF NOT EXISTS flavors (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      selling_price REAL,
      daily_capacity INTEGER NOT NULL DEFAULT 15,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(tenant_id, category_id, name)
    );

    CREATE TABLE IF NOT EXISTS lots (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      qty_initial INTEGER NOT NULL,
      qty_remaining INTEGER NOT NULL CHECK(qty_remaining >= 0),
      entry_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      origin_type TEXT NOT NULL CHECK(origin_type IN ('purchase', 'loan_in', 'return_in', 'transfer_in')),
      origin_store_id TEXT REFERENCES stores(id),
      origin_transfer_id TEXT,
      total_cost REAL,
      unit_cost REAL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'depleted', 'expired_closed')),
      qty_expired_written_off INTEGER NOT NULL DEFAULT 0,
      expired_at TEXT,
      created_by_user_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loans (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      direction TEXT NOT NULL CHECK(direction IN ('owed_by_us', 'owed_to_us')),
      partner_store_id TEXT NOT NULL REFERENCES stores(id),
      partner_tenant_id TEXT REFERENCES stores(id),
      transfer_id TEXT,
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      lot_id TEXT REFERENCES lots(id),
      expiry_date TEXT NOT NULL,
      qty_total INTEGER NOT NULL CHECK(qty_total > 0),
      qty_returned INTEGER NOT NULL DEFAULT 0 CHECK(qty_returned >= 0),
      loan_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('open', 'partial', 'settled')),
      notes TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_sales_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      sale_date TEXT NOT NULL,
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      qty_sold INTEGER NOT NULL CHECK(qty_sold >= 0),
      qty_day_shift INTEGER NOT NULL DEFAULT 0,
      qty_night_shift INTEGER NOT NULL DEFAULT 0,
      target_at_close INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      updated_by_user_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, sale_date, flavor_id)
    );

    CREATE TABLE IF NOT EXISTS operations_log (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      timestamp TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('purchase', 'loan_in', 'sale', 'loan_out', 'return_in', 'return_out', 'transfer_out', 'transfer_in', 'transfer_reversal', 'expiry_writeoff', 'manual_loss', 'loss_reversal', 'correction')),
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      lot_id TEXT,
      qty_delta INTEGER NOT NULL,
      origin_or_dest TEXT NOT NULL DEFAULT '',
      related_op_id TEXT,
      actor_user_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS inventory_losses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      lot_id TEXT NOT NULL REFERENCES lots(id),
      category_id TEXT,
      category_name_snapshot TEXT NOT NULL DEFAULT '',
      flavor_id TEXT,
      flavor_name_snapshot TEXT NOT NULL DEFAULT '',
      qty_lost INTEGER NOT NULL CHECK(qty_lost > 0),
      expiry_date TEXT NOT NULL,
      write_off_date TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(reason IN ('expiry', 'damage', 'operational', 'stock_adjustment', 'other')),
      source TEXT NOT NULL CHECK(source IN ('auto_expiry', 'manual')),
      unit_cost REAL,
      total_estimated_loss REAL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'reversed')),
      reversed_at TEXT,
      reversed_by_user_id TEXT,
      reversal_reason TEXT,
      actor_user_id TEXT,
      related_op_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expiry_check_runs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      checked_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success', 'failed')),
      lots_processed INTEGER NOT NULL DEFAULT 0,
      units_written_off INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inter_store_transfers (
      id TEXT PRIMARY KEY,
      transfer_code TEXT NOT NULL UNIQUE,
      origin_tenant_id TEXT NOT NULL REFERENCES stores(id),
      destination_tenant_id TEXT NOT NULL REFERENCES stores(id),
      origin_flavor_id TEXT NOT NULL,
      destination_flavor_id TEXT,
      flavor_name_snapshot TEXT NOT NULL,
      category_name_snapshot TEXT NOT NULL,
      source_lot_id TEXT,
      destination_lot_id TEXT,
      expiry_date TEXT NOT NULL,
      qty_requested INTEGER NOT NULL CHECK(qty_requested > 0),
      qty_sent INTEGER NOT NULL DEFAULT 0 CHECK(qty_sent >= 0),
      qty_received INTEGER NOT NULL DEFAULT 0 CHECK(qty_received >= 0),
      qty_returned INTEGER NOT NULL DEFAULT 0 CHECK(qty_returned >= 0),
      status TEXT NOT NULL CHECK(status IN ('pending', 'awaiting_confirmation', 'in_transit', 'received', 'partially_received', 'rejected', 'cancelled')),
      reason TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT NOT NULL REFERENCES users(id),
      confirmed_by_user_id TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transfer_events (
      id TEXT PRIMARY KEY,
      transfer_id TEXT NOT NULL REFERENCES inter_store_transfers(id) ON DELETE CASCADE,
      actor_tenant_id TEXT REFERENCES stores(id),
      actor_user_id TEXT REFERENCES users(id),
      event_type TEXT NOT NULL,
      qty INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      related_entity_id TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

function createIndexes(db: DatabaseSync): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memberships_user ON store_memberships(user_id);
    CREATE INDEX IF NOT EXISTS idx_memberships_tenant ON store_memberships(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_invitations_tenant ON invitations(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs(tenant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_categories_tenant ON categories(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_flavors_tenant ON flavors(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_lots_tenant_expiry ON lots(store_id, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_loans_tenant ON loans(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_sales_tenant_date ON daily_sales_logs(tenant_id, sale_date);
    CREATE INDEX IF NOT EXISTS idx_ops_tenant_ts ON operations_log(tenant_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_transfers_origin ON inter_store_transfers(origin_tenant_id);
    CREATE INDEX IF NOT EXISTS idx_transfers_dest ON inter_store_transfers(destination_tenant_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_tenant_read ON notifications(tenant_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_losses_tenant_date ON inventory_losses(tenant_id, write_off_date);
    CREATE INDEX IF NOT EXISTS idx_losses_lot ON inventory_losses(lot_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_losses_auto_lot
      ON inventory_losses(lot_id)
      WHERE source = 'auto_expiry' AND status = 'active';
    CREATE INDEX IF NOT EXISTS idx_expiry_runs_tenant ON expiry_check_runs(tenant_id, started_at);
  `);
}

function applyLossesAndExpiryMigration(db: DatabaseSync): void {
  const already = db
    .prepare('SELECT id FROM schema_migrations WHERE id = ?')
    .get(LOSSES_MIGRATION_ID);

  // Idempotently ensure new columns on stores and lots
  const storeCols = getTableColumns(db, 'stores');
  if (storeCols.length > 0 && !storeCols.includes('timezone')) {
    db.exec("ALTER TABLE stores ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Europe/Lisbon';");
  }

  const lotCols = getTableColumns(db, 'lots');
  if (lotCols.length > 0) {
    if (!lotCols.includes('status')) {
      db.exec("ALTER TABLE lots ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
    }
    if (!lotCols.includes('qty_expired_written_off')) {
      db.exec('ALTER TABLE lots ADD COLUMN qty_expired_written_off INTEGER NOT NULL DEFAULT 0;');
    }
    if (!lotCols.includes('expired_at')) {
      db.exec('ALTER TABLE lots ADD COLUMN expired_at TEXT;');
    }
  }

  // Safely rebuild operations_log if its CHECK constraint lacks loss operation types
  const opsSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'operations_log'")
    .get() as { sql?: string } | undefined;

  if (opsSqlRow?.sql && !opsSqlRow.sql.includes('expiry_writeoff')) {
    const beforeOps = (
      db.prepare('SELECT COUNT(*) as c FROM operations_log').get() as { c: number }
    ).c;

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        ALTER TABLE operations_log RENAME TO _old_operations_log_v2;
        CREATE TABLE operations_log (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          timestamp TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('purchase', 'loan_in', 'sale', 'loan_out', 'return_in', 'return_out', 'transfer_out', 'transfer_in', 'transfer_reversal', 'expiry_writeoff', 'manual_loss', 'loss_reversal', 'correction')),
          flavor_id TEXT NOT NULL REFERENCES flavors(id),
          lot_id TEXT,
          qty_delta INTEGER NOT NULL,
          origin_or_dest TEXT NOT NULL DEFAULT '',
          related_op_id TEXT,
          actor_user_id TEXT,
          notes TEXT NOT NULL DEFAULT '',
          is_demo INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO operations_log (
          id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
          related_op_id, actor_user_id, notes, is_demo
        )
        SELECT
          id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
          related_op_id, actor_user_id, notes, is_demo
        FROM _old_operations_log_v2;
        DROP TABLE _old_operations_log_v2;
      `);

      const afterOps = (
        db.prepare('SELECT COUNT(*) as c FROM operations_log').get() as { c: number }
      ).c;
      if (beforeOps !== afterOps) {
        throw new Error(
          `Falha ao migrar operations_log: antes=${beforeOps}, depois=${afterOps}`
        );
      }

      db.exec('COMMIT;');
      db.exec('PRAGMA foreign_keys = ON;');
    } catch (err) {
      db.exec('ROLLBACK;');
      db.exec('PRAGMA foreign_keys = ON;');
      throw err;
    }
  }

  // Ensure new tables & indexes exist
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_losses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      lot_id TEXT NOT NULL REFERENCES lots(id),
      category_id TEXT,
      category_name_snapshot TEXT NOT NULL DEFAULT '',
      flavor_id TEXT,
      flavor_name_snapshot TEXT NOT NULL DEFAULT '',
      qty_lost INTEGER NOT NULL CHECK(qty_lost > 0),
      expiry_date TEXT NOT NULL,
      write_off_date TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(reason IN ('expiry', 'damage', 'operational', 'stock_adjustment', 'other')),
      source TEXT NOT NULL CHECK(source IN ('auto_expiry', 'manual')),
      unit_cost REAL,
      total_estimated_loss REAL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'reversed')),
      reversed_at TEXT,
      reversed_by_user_id TEXT,
      reversal_reason TEXT,
      actor_user_id TEXT,
      related_op_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expiry_check_runs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      checked_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success', 'failed')),
      lots_processed INTEGER NOT NULL DEFAULT 0,
      units_written_off INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    );
  `);

  createIndexes(db);

  if (!already) {
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(
      LOSSES_MIGRATION_ID,
      new Date().toISOString()
    );
  }
}

function migrateLegacySingleTenant(db: DatabaseSync, dbPath: string): MigrationVerificationReport {
  const backupPath = createBackupFile(db, dbPath, 'pre-multitenant');
  const before = computeTotals(db);
  const now = new Date().toISOString();

  // Detect the primary existing store dynamically from DB data (zero hardcoded store ID)
  const primaryRow =
    (db.prepare('SELECT id FROM stores WHERE is_primary = 1 ORDER BY id ASC LIMIT 1').get() as
      | { id: string }
      | undefined) ||
    (db.prepare('SELECT id FROM stores ORDER BY id ASC LIMIT 1').get() as { id: string } | undefined);

  if (!primaryRow) {
    throw new Error('Migração abortada: nenhuma loja encontrada na base de dados legada.');
  }
  const primaryTenantId = primaryRow.id;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    // Preserve legacy app_settings snapshot before rebuilding tables
    const legacySettings = tableExists(db, 'app_settings')
      ? (db.prepare('SELECT key, value FROM app_settings').all() as Array<{
          key: string;
          value: string;
        }>)
      : [];

    // Rename legacy tables
    db.exec(`
      ALTER TABLE stores RENAME TO _legacy_stores;
      ALTER TABLE categories RENAME TO _legacy_categories;
      ALTER TABLE flavors RENAME TO _legacy_flavors;
      ALTER TABLE lots RENAME TO _legacy_lots;
      ALTER TABLE loans RENAME TO _legacy_loans;
      ALTER TABLE daily_sales_logs RENAME TO _legacy_daily_sales_logs;
      ALTER TABLE operations_log RENAME TO _legacy_operations_log;
    `);

    // Create full v2 schema
    createV2Tables(db);

    // 1. Migrate stores
    const legacyStores = db
      .prepare('SELECT id, name, city, is_primary, active FROM _legacy_stores')
      .all() as Array<{
      id: string;
      name: string;
      city: string;
      is_primary: number;
      active: number;
    }>;
    const insertStore = db.prepare(`
      INSERT INTO stores (
        id, slug, name, city, location, internal_code, contact_email, contact_phone,
        is_primary, status, active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, 0, ?, ?)
    `);
    for (const s of legacyStores) {
      const code = s.id
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toUpperCase()
        .slice(0, 12);
      insertStore.run(
        s.id,
        s.id,
        s.name,
        s.city || 'Lisboa',
        s.city || 'Lisboa',
        code,
        s.is_primary,
        s.active ? 'active' : 'inactive',
        s.active,
        now,
        now
      );
    }

    // 2. Migrate categories -> scoped to primaryTenantId
    db.prepare(`
      INSERT INTO categories (id, tenant_id, name, sort_order, active)
      SELECT id, ?, name, sort_order, active FROM _legacy_categories
    `).run(primaryTenantId);

    // 3. Migrate flavors -> scoped to primaryTenantId
    db.prepare(`
      INSERT INTO flavors (id, tenant_id, category_id, name, selling_price, daily_capacity, active)
      SELECT id, ?, category_id, name, selling_price, daily_capacity, active FROM _legacy_flavors
    `).run(primaryTenantId);

    // 4. Migrate lots -> preserve exact store_id (fallback to primaryTenantId if null)
    db.prepare(`
      INSERT INTO lots (
        id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
        origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost, notes,
        created_by_user_id, is_demo, created_at
      )
      SELECT
        id, COALESCE(store_id, ?), flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
        origin_type, origin_store_id, NULL, total_cost, unit_cost, notes,
        NULL, is_demo, created_at
      FROM _legacy_lots
    `).run(primaryTenantId);

    // 5. Migrate loans -> scoped to primaryTenantId
    db.prepare(`
      INSERT INTO loans (
        id, tenant_id, direction, partner_store_id, partner_tenant_id, transfer_id,
        flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status,
        notes, created_by_user_id, is_demo, created_at
      )
      SELECT
        id, ?, direction, partner_store_id, NULL, NULL,
        flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status,
        notes, NULL, is_demo, created_at
      FROM _legacy_loans
    `).run(primaryTenantId);

    // 6. Migrate daily_sales_logs -> scoped to primaryTenantId
    db.prepare(`
      INSERT INTO daily_sales_logs (
        id, tenant_id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
        target_at_close, notes, updated_by_user_id, is_demo, updated_at
      )
      SELECT
        id, ?, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
        target_at_close, notes, NULL, is_demo, updated_at
      FROM _legacy_daily_sales_logs
    `).run(primaryTenantId);

    // 7. Migrate operations_log -> scoped to primaryTenantId
    db.prepare(`
      INSERT INTO operations_log (
        id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
        related_op_id, actor_user_id, notes, is_demo
      )
      SELECT
        id, ?, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
        related_op_id, NULL, notes, is_demo
      FROM _legacy_operations_log
    `).run(primaryTenantId);

    // 8. Migrate settings -> tenant_settings (drops legacy shared passcode_hash)
    const insertTenantSetting = db.prepare(
      'INSERT INTO tenant_settings (tenant_id, key, value) VALUES (?, ?, ?) ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value'
    );
    for (const row of legacySettings) {
      if (row.key === 'passcode_hash') continue;
      insertTenantSetting.run(primaryTenantId, row.key, row.value);
    }

    // 9. Drop legacy tables
    db.exec(`
      DROP TABLE _legacy_operations_log;
      DROP TABLE _legacy_daily_sales_logs;
      DROP TABLE _legacy_loans;
      DROP TABLE _legacy_lots;
      DROP TABLE _legacy_flavors;
      DROP TABLE _legacy_categories;
      DROP TABLE _legacy_stores;
    `);
    if (tableExists(db, 'app_settings')) {
      db.exec('DROP TABLE app_settings;');
    }

    createIndexes(db);

    // 10. Validate exact pre/post migration totals
    const after = computeTotals(db);
    const mismatches: string[] = [];
    for (const key of Object.keys(before) as Array<keyof MigrationTotals>) {
      if (before[key] !== after[key]) {
        mismatches.push(`${key}: antes=${before[key]} depois=${after[key]}`);
      }
    }
    if (mismatches.length > 0) {
      throw new Error(`Validação pós-migração falhou: ${mismatches.join(', ')}`);
    }

    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(
      MULTITENANT_MIGRATION_ID,
      now
    );

    db.exec('COMMIT;');
    db.exec('PRAGMA foreign_keys = ON;');

    return {
      migrated: true,
      backupPath,
      primaryTenantId,
      before,
      after,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    db.exec('PRAGMA foreign_keys = ON;');
    throw err;
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  const isLegacy =
    tableExists(db, 'categories') && !getTableColumns(db, 'categories').includes('tenant_id');

  if (isLegacy) {
    const report = migrateLegacySingleTenant(db, dbPath);
    lastMigrationReport = report;
    console.log(
      `[Migração Multi-Tenant] Concluída para tenant #1 (${report.primaryTenantId}). Backup: ${report.backupPath || 'memória'}. Totais validados:`,
      report.after
    );
  } else {
    createV2Tables(db);
    createIndexes(db);
    const existingMigration = db
      .prepare('SELECT id FROM schema_migrations WHERE id = ?')
      .get(MULTITENANT_MIGRATION_ID);
    if (!existingMigration) {
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(
        MULTITENANT_MIGRATION_ID,
        new Date().toISOString()
      );
    }
  }

  applyLossesAndExpiryMigration(db);

  return db;
}

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (dbInstance && dbInstancePath === dbPath) return dbInstance;
  dbInstance = openDatabase(dbPath);
  dbInstancePath = dbPath;
  return dbInstance;
}

export function resetDbInstanceForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
  }
  dbInstance = null;
  dbInstancePath = null;
}

export function getTenantSetting<T>(
  db: DatabaseSync,
  tenantId: string,
  key: string,
  fallback: T
): T {
  const row = db
    .prepare('SELECT value FROM tenant_settings WHERE tenant_id = ? AND key = ?')
    .get(tenantId, key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setTenantSetting(
  db: DatabaseSync,
  tenantId: string,
  key: string,
  value: unknown
): void {
  db.prepare(
    `INSERT INTO tenant_settings (tenant_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value`
  ).run(tenantId, key, JSON.stringify(value));
}

export function getPlatformSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setPlatformSetting(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO platform_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, JSON.stringify(value));
}
