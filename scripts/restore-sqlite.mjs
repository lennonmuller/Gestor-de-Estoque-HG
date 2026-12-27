#!/usr/bin/env node
/**
 * Safe verified SQLite restore script.
 * Checks SHA-256 checksum (if present), verifies `PRAGMA integrity_check`,
 * saves a safety copy of the current DB (if it exists), removes stale WAL/SHM files,
 * and replaces the target DB atomically.
 *
 * IMPORTANT: Stop the running server before restoring production DB_PATH.
 *
 * Usage:
 *   node scripts/restore-sqlite.mjs <caminho-do-backup.db.bak> [--target ./data/sumos.db]
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function runRestore({ backupFile, targetPath }) {
  const absBackup = resolve(backupFile);
  const absTarget = resolve(targetPath);

  if (!existsSync(absBackup)) {
    throw new Error(`Ficheiro de backup não encontrado: ${absBackup}`);
  }

  // Verify SHA-256 checksum if sidecar exists
  const checksumFile = `${absBackup}.sha256`;
  if (existsSync(checksumFile)) {
    const expectedLine = readFileSync(checksumFile, 'utf8').trim();
    const expectedHash = expectedLine.split(/\s+/)[0];
    const actualHash = createHash('sha256').update(readFileSync(absBackup)).digest('hex');
    if (expectedHash && actualHash !== expectedHash) {
      throw new Error('Checksum SHA-256 não corresponde ao ficheiro de backup. Restauro cancelado.');
    }
  }

  // Verify SQLite integrity before overwriting anything
  const check = new DatabaseSync(absBackup, { readOnly: true });
  try {
    const row = check.prepare('PRAGMA integrity_check').get();
    if ((row?.integrity_check ?? 'error') !== 'ok') {
      throw new Error(`Backup corrompido (integrity_check=${row?.integrity_check}).`);
    }
  } finally {
    check.close();
  }

  mkdirSync(dirname(absTarget), { recursive: true });

  let safetyCopy = null;
  if (existsSync(absTarget)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    safetyCopy = `${absTarget}.pre-restore-${stamp}.bak`;
    copyFileSync(absTarget, safetyCopy);
  }

  // Clean stale WAL/SHM files so restored DB opens consistently
  rmSync(`${absTarget}-wal`, { force: true });
  rmSync(`${absTarget}-shm`, { force: true });

  const tempTarget = `${absTarget}.restoring-${process.pid}`;
  copyFileSync(absBackup, tempTarget);
  renameSync(tempTarget, absTarget);

  // Confirm restored file opens cleanly
  const verify = new DatabaseSync(absTarget, { readOnly: true });
  let integrity = 'error';
  try {
    integrity = verify.prepare('PRAGMA integrity_check').get()?.integrity_check ?? 'error';
  } finally {
    verify.close();
  }
  if (integrity !== 'ok') {
    throw new Error(`Falha ao validar base restaurada: ${integrity}`);
  }

  return { targetPath: absTarget, safetyCopy, integrity };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const backupFile = args[0];
  const targetIdx = args.indexOf('--target');
  const targetPath =
    targetIdx !== -1 && args[targetIdx + 1]
      ? args[targetIdx + 1]
      : process.env.DB_PATH || './data/sumos.db';

  if (!backupFile) {
    console.error('Uso: node scripts/restore-sqlite.mjs <ficheiro.db.bak> [--target ./data/sumos.db]');
    process.exit(1);
  }
  try {
    const res = runRestore({ backupFile, targetPath });
    console.log(JSON.stringify({ ok: true, ...res }, null, 2));
  } catch (err) {
    console.error('[Restore ERROR]', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
