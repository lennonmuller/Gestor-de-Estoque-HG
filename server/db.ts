import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  const configured = process.env.DB_PATH || './data/sumos.db';
  return resolve(process.cwd(), configured);
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = getDbPath();
  mkdirSync(dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS stores (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Lisboa',
      is_primary INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS flavors (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES categories(id),
      name TEXT NOT NULL,
      selling_price REAL,
      daily_capacity INTEGER NOT NULL DEFAULT 15,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(category_id, name)
    );

    CREATE TABLE IF NOT EXISTS lots (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL REFERENCES stores(id),
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      qty_initial INTEGER NOT NULL,
      qty_remaining INTEGER NOT NULL CHECK(qty_remaining >= 0),
      entry_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      origin_type TEXT NOT NULL CHECK(origin_type IN ('purchase', 'loan_in', 'return_in')),
      origin_store_id TEXT REFERENCES stores(id),
      total_cost REAL,
      unit_cost REAL,
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loans (
      id TEXT PRIMARY KEY,
      direction TEXT NOT NULL CHECK(direction IN ('owed_by_us', 'owed_to_us')),
      partner_store_id TEXT NOT NULL REFERENCES stores(id),
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      lot_id TEXT REFERENCES lots(id),
      expiry_date TEXT NOT NULL,
      qty_total INTEGER NOT NULL CHECK(qty_total > 0),
      qty_returned INTEGER NOT NULL DEFAULT 0 CHECK(qty_returned >= 0),
      loan_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('open', 'partial', 'settled')),
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_sales_logs (
      id TEXT PRIMARY KEY,
      sale_date TEXT NOT NULL,
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      qty_sold INTEGER NOT NULL CHECK(qty_sold >= 0),
      qty_day_shift INTEGER NOT NULL DEFAULT 0,
      qty_night_shift INTEGER NOT NULL DEFAULT 0,
      target_at_close INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(sale_date, flavor_id)
    );

    CREATE TABLE IF NOT EXISTS operations_log (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('purchase', 'loan_in', 'sale', 'loan_out', 'return_in', 'return_out', 'correction')),
      flavor_id TEXT NOT NULL REFERENCES flavors(id),
      lot_id TEXT,
      qty_delta INTEGER NOT NULL,
      origin_or_dest TEXT NOT NULL DEFAULT '',
      related_op_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  dbInstance = db;
  return db;
}

export function getSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, JSON.stringify(value));
}
