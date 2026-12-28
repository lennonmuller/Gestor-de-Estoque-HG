import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { openDatabase } from './db';
import { createApiRouter } from './routes';
import { todayIsoInTimezone } from '../src/domain/fefo';
import { runBackup } from '../scripts/backup-sqlite.mjs';
import { runRestore } from '../scripts/restore-sqlite.mjs';

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

test('Health check, CRON_SECRET expiry endpoint, and Cookie SameSite=Lax hardening', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-deploy-test-'));
  const dbPath = join(dir, 'deploy.db');
  const db = openDatabase(dbPath);
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(db));

  const server: Server = await new Promise((resolvePromise) => {
    const s = app.listen(0, '127.0.0.1', () => resolvePromise(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  const prevSecret = process.env.CRON_SECRET;
  const prevSameSite = process.env.COOKIE_SAME_SITE;
  const prevCookieSecure = process.env.COOKIE_SECURE;

  t.after(async () => {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
    if (prevSameSite === undefined) delete process.env.COOKIE_SAME_SITE;
    else process.env.COOKIE_SAME_SITE = prevSameSite;
    if (prevCookieSecure === undefined) delete process.env.COOKIE_SECURE;
    else process.env.COOKIE_SECURE = prevCookieSecure;
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // 1. GET /api/health returns minimal status without leaking tenant data
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  assert.equal(healthJson.status, 'ok');
  assert.equal(healthJson.database, 'ok');
  assert.equal('stores' in healthJson, false);
  assert.equal('users' in healthJson, false);

  // 2. External cron disabled (503) when CRON_SECRET is unset
  delete process.env.CRON_SECRET;
  const disabledRes = await fetch(`${baseUrl}/api/internal/expiry-check`, { method: 'POST' });
  assert.equal(disabledRes.status, 503);

  // 3. Configure CRON_SECRET -> reject wrong/missing Bearer token with 401
  process.env.CRON_SECRET = 'test-cron-secret-value-123456';
  const unauthRes = await fetch(`${baseUrl}/api/internal/expiry-check`, { method: 'POST' });
  assert.equal(unauthRes.status, 401);
  const wrongRes = await fetch(`${baseUrl}/api/internal/expiry-check`, {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(wrongRes.status, 401);

  // 4. Bootstrap with COOKIE_SECURE=true & COOKIE_SAME_SITE=lax -> check cookie flags
  process.env.COOKIE_SECURE = 'true';
  process.env.COOKIE_SAME_SITE = 'lax';
  const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'ops@example.test',
      password: 'StrongPassword!123',
      displayName: 'Ops Admin',
      storeName: 'Unidade Produção',
      storeLocation: 'Lisboa',
    }),
  });
  assert.equal(bootRes.status, 201);
  const setCookie = bootRes.headers.get('set-cookie') || '';
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Secure/i);
  const bootJson = (await bootRes.json()) as any;
  const storeId: string = bootJson.session.activeTenantId;

  // Insert an expired lot directly, trigger external cron endpoint, confirm idempotent write-off
  const today = todayIsoInTimezone('Europe/Lisbon');
  const yesterday = addDays(today, -1);
  const flavorRow = db
    .prepare('SELECT id FROM flavors WHERE tenant_id = ? LIMIT 1')
    .get(storeId) as { id: string };
  db.prepare(
    `INSERT INTO lots (
      id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
      origin_type, origin_store_id, total_cost, unit_cost, notes, status,
      qty_expired_written_off, expired_at, is_demo, created_at
    ) VALUES ('LOT-CRON-1', ?, ?, 12, 5, ?, ?, 'purchase', NULL, 24, 2, 'teste cron', 'active', 0, NULL, 0, ?)`
  ).run(storeId, flavorRow.id, addDays(today, -5), yesterday, new Date().toISOString());

  const cronRes1 = await fetch(`${baseUrl}/api/internal/expiry-check`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-cron-secret-value-123456' },
  });
  assert.equal(cronRes1.status, 200);
  const cronJson1 = (await cronRes1.json()) as any;
  assert.equal(cronJson1.ok, true);
  assert.equal(cronJson1.totalLotsProcessed, 1);
  assert.equal(cronJson1.totalUnitsWrittenOff, 5);

  const cronRes2 = await fetch(`${baseUrl}/api/internal/expiry-check`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-cron-secret-value-123456' },
  });
  assert.equal(cronRes2.status, 200);
  const cronJson2 = (await cronRes2.json()) as any;
  assert.equal(cronJson2.totalLotsProcessed, 0);
  assert.equal(cronJson2.totalUnitsWrittenOff, 0);
});

test('SQLite backup and restore scripts preserve data integrity and reject tampered checksums', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-backup-test-'));
  const dbPath = join(dir, 'source.db');
  const backupDir = join(dir, 'backups');
  const restoredPath = join(dir, 'restored', 'sumos.db');

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const db = openDatabase(dbPath);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stores (id, slug, name, city, location, internal_code, status, timezone, is_demo, is_primary, active, created_at, updated_at)
     VALUES ('unit-b', 'unit-b', 'Unidade Backup', 'Porto', 'Porto', 'HG-BK', 'active', 'Europe/Lisbon', 0, 0, 1, ?, ?)`
  ).run(now, now);
  db.close();

  const backupRes = runBackup({ dbPath, backupDir, retentionDays: 14 });
  assert.equal(backupRes.integrity, 'ok');
  assert.ok(existsSync(backupRes.backupFile));
  assert.ok(existsSync(backupRes.checksumFile));
  const counts = backupRes.counts as Record<string, number>;
  assert.ok((counts.stores ?? 0) >= 1);

  const restoreRes = runRestore({ backupFile: backupRes.backupFile, targetPath: restoredPath });
  assert.equal(restoreRes.integrity, 'ok');

  const reopened = openDatabase(restoredPath);
  const found = reopened.prepare("SELECT name FROM stores WHERE id = 'unit-b'").get() as
    | { name: string }
    | undefined;
  assert.equal(found?.name, 'Unidade Backup');
  reopened.close();

  // Tampering with checksum must abort restore
  writeFileSync(backupRes.checksumFile, `0000000000000000000000000000000000000000000000000000000000000000  tampered.db.bak\n`);
  assert.throws(() => {
    runRestore({ backupFile: backupRes.backupFile, targetPath: restoredPath });
  }, /Checksum SHA-256/);
});

test('Embedded Electron desktop runtime persists data, binds only to 127.0.0.1, backs up, and runs expiry check', async (t) => {
  const { startEmbeddedDesktopServer, createDesktopBackup, checkSqliteIntegrity } = await import(
    './desktop-runtime'
  );
  const { seedDemoDataForTenant, clearDemoDataForTenant } = await import('./seed');

  const dataRoot = mkdtempSync(join(tmpdir(), 'hg-desktop-appdata-'));
  const staticDir = mkdtempSync(join(tmpdir(), 'hg-desktop-static-'));
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html><body>OK</body></html>');

  const envKeys = [
    'NODE_ENV',
    'DB_PATH',
    'BACKUP_DIR',
    'COOKIE_SECURE',
    'COOKIE_SAME_SITE',
    'TRUST_PROXY',
    'DESKTOP_MODE',
  ] as const;
  const prevEnv = new Map<string, string | undefined>(envKeys.map((k) => [k, process.env[k]]));

  t.after(() => {
    for (const key of envKeys) {
      const val = prevEnv.get(key);
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(staticDir, { recursive: true, force: true });
  });

  // First launch (DB does not exist yet)
  const srv1 = await startEmbeddedDesktopServer({ dataRoot, staticDir, port: 0 });
  try {
    assert.ok(srv1.url.startsWith('http://127.0.0.1:'));
    assert.equal(srv1.integrityStatus, 'Base de dados ainda não criada.');

    // Bootstrap Bairro Azul offline via loopback HTTP and confirm session cookie works without HTTPS
    const boot = await fetch(`${srv1.url}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'gestora@bairroazul.local',
        password: 'DemoPassword!123',
        displayName: 'Gestora Bairro Azul',
        storeName: 'Honest Greens - Bairro Azul',
        storeLocation: 'Lisboa',
      }),
    });
    assert.equal(boot.status, 201);
    const setCookie = boot.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.doesNotMatch(setCookie, /;\s*Secure/i);
    const bootJson = (await boot.json()) as any;
    const storeId: string = bootJson.session.activeTenantId;

    // Seed Bairro Azul demo data -> includes an expired lot that auto-writes off into inventory_losses
    seedDemoDataForTenant(srv1.db, storeId, true);
    const demoLossCount = srv1.db
      .prepare('SELECT COUNT(*) as c FROM inventory_losses WHERE tenant_id = ? AND is_demo = 1')
      .get(storeId) as { c: number };
    assert.ok(demoLossCount.c >= 1, 'Demo seed should generate at least one automatic expiry loss');

    // Clear demo -> leaves zero demo lots and zero demo losses
    clearDemoDataForTenant(srv1.db, storeId);
    const afterClear = srv1.db
      .prepare('SELECT COUNT(*) as c FROM inventory_losses WHERE tenant_id = ? AND is_demo = 1')
      .get(storeId) as { c: number };
    assert.equal(afterClear.c, 0);

    // Manual backup + integrity check
    const bk = createDesktopBackup({
      dbPath: srv1.dirs.dbPath,
      backupDir: srv1.dirs.backupDir,
      retentionDays: 30,
      label: 'manual',
    });
    assert.equal(bk.integrity, 'ok');
    assert.equal(checkSqliteIntegrity(bk.backupFile).ok, true);
  } finally {
    await srv1.close();
  }

  // Second launch reopens the exact same persistent DB (no wipe on restart!) and confirms integrity === 'ok'
  const srv2 = await startEmbeddedDesktopServer({ dataRoot, staticDir, port: 0 });
  try {
    assert.equal(srv2.integrityStatus, 'ok');
    const status2 = await fetch(`${srv2.url}/api/auth/status`);
    const statusJson2 = (await status2.json()) as any;
    assert.equal(statusJson2.needsBootstrap, false);
  } finally {
    await srv2.close();
  }
});

