#!/usr/bin/env node
/**
 * Safe online SQLite backup script (compatible with WAL mode).
 * Uses SQLite's `VACUUM INTO`, verifies `PRAGMA integrity_check`,
 * generates a `.sha256` checksum file, and rotates old backups.
 *
 * Usage:
 *   node scripts/backup-sqlite.mjs
 *   DB_PATH=./data/sumos.db BACKUP_DIR=./data/backups BACKUP_RETENTION_DAYS=14 node scripts/backup-sqlite.mjs
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function runBackup({
  dbPath = resolve(process.cwd(), process.env.DB_PATH || './data/sumos.db'),
  backupDir = resolve(process.cwd(), process.env.BACKUP_DIR || './data/backups'),
  retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 14),
} = {}) {
  if (!existsSync(dbPath)) {
    throw new Error(`Base de dados não encontrada em: ${dbPath}`);
  }
  mkdirSync(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = join(backupDir, `sumos-backup-${stamp}.db.bak`);
  const escapedPath = backupFile.replace(/'/g, "''");

  const src = new DatabaseSync(dbPath, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${escapedPath}'`);
  } finally {
    src.close();
  }

  // Verify backup integrity
  const check = new DatabaseSync(backupFile, { readOnly: true });
  let integrity = 'unknown';
  let counts = {};
  try {
    const row = check.prepare('PRAGMA integrity_check').get();
    integrity = row?.integrity_check ?? 'error';
    if (integrity !== 'ok') {
      throw new Error(`Falha na verificação de integridade do backup: ${integrity}`);
    }
    const tables = ['stores', 'users', 'lots', 'daily_sales_logs', 'operations_log', 'inventory_losses'];
    for (const t of tables) {
      const exists = check
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
        .get(t);
      if (exists) {
        counts[t] = check.prepare(`SELECT COUNT(*) as c FROM ${t}`).get()?.c ?? 0;
      }
    }
  } finally {
    check.close();
  }

  const sha256 = createHash('sha256').update(readFileSync(backupFile)).digest('hex');
  const checksumFile = `${backupFile}.sha256`;
  writeFileSync(checksumFile, `${sha256}  ${basename(backupFile)}\n`, 'utf8');

  // Rotate backups older than retentionDays (never delete the newly created backup)
  let removed = 0;
  if (Number.isFinite(retentionDays) && retentionDays > 0) {
    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    for (const file of readdirSync(backupDir)) {
      if (!file.startsWith('sumos-backup-') || !file.endsWith('.db.bak')) continue;
      const fullPath = join(backupDir, file);
      if (fullPath === backupFile) continue;
      if (statSync(fullPath).mtimeMs < cutoffMs) {
        rmSync(fullPath, { force: true });
        rmSync(`${fullPath}.sha256`, { force: true });
        removed += 1;
      }
    }
  }

  return { backupFile, checksumFile, sha256, integrity, counts, removed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const res = runBackup();
    console.log(JSON.stringify({ ok: true, ...res }, null, 2));
  } catch (err) {
    console.error('[Backup ERROR]', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
