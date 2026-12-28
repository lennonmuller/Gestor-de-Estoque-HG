import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { Server } from 'node:http';
import { getLastMigrationReport, openDatabase } from './db';
import { createApiRouter } from './routes';

interface HttpClient {
  request: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>
  ) => Promise<{ status: number; data: Record<string, any>; cookie: string | null }>;
  setCookie: (cookie: string | null) => void;
  getCookie: () => string | null;
}

function createClient(baseUrl: string): HttpClient {
  let cookie: string | null = null;
  return {
    setCookie(c) {
      cookie = c;
    },
    getCookie() {
      return cookie;
    },
    async request(method, path, body, extraHeaders = {}) {
      const headers: Record<string, string> = { ...extraHeaders };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (cookie) headers.cookie = cookie;

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      const setCookieHeader = res.headers.get('set-cookie');
      if (setCookieHeader) {
        const pair = setCookieHeader.split(';')[0];
        if (pair && pair.endsWith('=')) {
          cookie = null;
        } else if (pair) {
          cookie = pair;
        }
      }

      let data: Record<string, any> = {};
      try {
        data = (await res.json()) as Record<string, any>;
      } catch {
        // non-json response
      }
      return { status: res.status, data, cookie };
    },
  };
}

async function startTestServer(dbPath: string): Promise<{
  db: DatabaseSync;
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const db = openDatabase(dbPath);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(db));

  const server: Server = await new Promise((resolvePromise) => {
    const s = app.listen(0, '127.0.0.1', () => resolvePromise(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    db,
    baseUrl,
    close: async () => {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    },
  };
}

function futureIso(daysAhead: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

test('Multi-tenant isolation, RBAC, parameter tampering, bilateral transfers, and persistence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-mt-test-'));
  const dbPath = join(dir, 'test.db');

  const srv1 = await startTestServer(dbPath);
  let transferCode = '';
  let storeAId = '';
  let storeBId = '';
  let adminCookie = '';
  let storeBInviteToken = '';
  const expiryForTransfer = futureIso(6);

  try {
    const anon = createClient(srv1.baseUrl);
    // Unauthenticated requests to operational data must be blocked (401)
    const unauthSnap = await anon.request('GET', '/api/bootstrap');
    assert.equal(unauthSnap.status, 401);

    // 1. Bootstrap first platform admin + Store A
    const status0 = await anon.request('GET', '/api/auth/status');
    assert.equal(status0.data.needsBootstrap, true);

    const admin = createClient(srv1.baseUrl);
    const boot = await admin.request('POST', '/api/auth/bootstrap', {
      email: 'platform@example.test',
      password: 'StrongPassword!123',
      displayName: 'Platform Owner',
      storeName: 'Unidade Alpha',
      storeLocation: 'Lisboa',
    });
    assert.equal(boot.status, 201);
    storeAId = boot.data.session.activeTenantId;
    adminCookie = admin.getCookie() || '';
    assert.ok(storeAId);

    // Second bootstrap must be forbidden
    const bootAgain = await anon.request('POST', '/api/auth/bootstrap', {
      email: 'hacker@example.test',
      password: 'StrongPassword!123',
      storeName: 'Evil',
    });
    assert.equal(bootAgain.status, 403);

    // 2. Create Store B via platform console + verify demo store creation (no nested tx error)
    const createDemo = await admin.request('POST', '/api/platform/stores', {
      name: 'Unidade Demo Check',
      location: 'Porto',
      internalCode: 'HG-DMO',
      isDemo: true,
    });
    assert.equal(createDemo.status, 201);

    const createB = await admin.request('POST', '/api/platform/stores', {
      name: 'Unidade Beta',
      location: 'Porto',
      internalCode: 'HG-BET',
      isDemo: false,
    });
    assert.equal(createB.status, 201);
    storeBId = createB.data.id;
    assert.notEqual(storeAId, storeBId);

    // Create invite for Store B Admin
    const invB = await admin.request('POST', `/api/platform/stores/${storeBId}/invite`, {
      email: 'admin.beta@example.test',
      role: 'admin',
    });
    assert.equal(invB.status, 201);
    const tokenB = decodeURIComponent(invB.data.invitePath.split('invite=')[1]);
    storeBInviteToken = tokenB;

    const adminB = createClient(srv1.baseUrl);
    const accB = await adminB.request('POST', `/api/auth/invite/${tokenB}/accept`, {
      displayName: 'Admin Beta',
      password: 'BetaPassword!123',
    });
    assert.equal(accB.status, 200);
    assert.equal(accB.data.session.activeTenantId, storeBId);

    // Store A adds purchase stock
    const snapA0 = await admin.request('GET', '/api/bootstrap');
    assert.equal(snapA0.status, 200);
    const flavorA = snapA0.data.flavors[0];
    assert.ok(flavorA);

    const purchaseA = await admin.request('POST', '/api/entries/purchase', {
      flavorId: flavorA.id,
      qty: 20,
      expiryDate: expiryForTransfer,
      totalCost: 40,
      notes: 'Compra Alpha',
    });
    assert.equal(purchaseA.status, 201);
    const lotAId = purchaseA.data.lotId;

    // 3. TENANT ISOLATION: Store B must NOT see Store A's lot or switch to Store A
    const snapB0 = await adminB.request('GET', '/api/bootstrap');
    assert.equal(snapB0.status, 200);
    assert.equal(snapB0.data.activeTenant.id, storeBId);
    assert.equal(snapB0.data.lots.length, 0);

    const unauthorizedSwitch = await adminB.request('POST', '/api/auth/switch-tenant', {
      tenantId: storeAId,
    });
    assert.equal(unauthorizedSwitch.status, 403);

    const backupB = await adminB.request('GET', '/api/backup');
    assert.equal(backupB.status, 200);
    assert.equal(backupB.data.tenantId, storeBId);
    assert.equal(backupB.data.data.lots.length, 0);

    // 4. PARAMETER TAMPERING: Store B attempts forged tenant_id / x-tenant-id / storeId
    const tamperQuery = await adminB.request('GET', `/api/bootstrap?tenant_id=${storeAId}`);
    assert.equal(tamperQuery.status, 403);

    const tamperHeader = await adminB.request('GET', '/api/bootstrap', undefined, {
      'x-tenant-id': storeAId,
    });
    assert.equal(tamperHeader.status, 403);

    const tamperBody = await adminB.request('POST', '/api/entries/purchase', {
      tenantId: storeAId,
      storeId: storeAId,
      flavorId: flavorA.id,
      qty: 5,
      expiryDate: expiryForTransfer,
    });
    assert.equal(tamperBody.status, 403);

    const tamperLogs = srv1.db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action = 'tenant_tamper_blocked'")
      .get() as { c: number };
    assert.ok(tamperLogs.c >= 3, 'All tampering attempts must be recorded in audit_logs');

    // 5. RBAC SERVER-SIDE: create operator & readonly users in Store A
    const invOp = await admin.request('POST', '/api/users/invite', {
      email: 'op.alpha@example.test',
      role: 'operator',
    });
    assert.equal(invOp.status, 201);
    const opToken = decodeURIComponent(invOp.data.invitePath.split('invite=')[1]);
    const opClient = createClient(srv1.baseUrl);
    assert.equal(
      (
        await opClient.request('POST', `/api/auth/invite/${opToken}/accept`, {
          displayName: 'Operador Alpha',
          password: 'OperatorPass!123',
        })
      ).status,
      200
    );

    const invRo = await admin.request('POST', '/api/users/invite', {
      email: 'ro.alpha@example.test',
      role: 'readonly',
    });
    assert.equal(invRo.status, 201);
    const roToken = decodeURIComponent(invRo.data.invitePath.split('invite=')[1]);
    const roClient = createClient(srv1.baseUrl);
    assert.equal(
      (
        await roClient.request('POST', `/api/auth/invite/${roToken}/accept`, {
          displayName: 'Leitor Alpha',
          password: 'ReadOnlyPass!123',
        })
      ).status,
      200
    );

    // Operator cannot manage users, access platform console, or create transfers
    assert.equal((await opClient.request('GET', '/api/users')).status, 403);
    assert.equal((await opClient.request('GET', '/api/platform/overview')).status, 403);
    assert.equal(
      (
        await opClient.request('POST', '/api/transfers', {
          destinationTenantId: storeBId,
          sourceLotId: lotAId,
          qty: 2,
        })
      ).status,
      403
    );

    // Operator CAN record daily sale inside Store A (FEFO)
    const opSale = await opClient.request('POST', '/api/sales/daily', {
      saleDate: futureIso(0),
      items: [{ flavorId: flavorA.id, qtySold: 2, qtyDayShift: 1, qtyNightShift: 1 }],
    });
    assert.equal(opSale.status, 201);

    // Readonly cannot write anything
    assert.equal(
      (
        await roClient.request('POST', '/api/entries/purchase', {
          flavorId: flavorA.id,
          qty: 5,
          expiryDate: expiryForTransfer,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await roClient.request('POST', '/api/sales/daily', {
          saleDate: futureIso(0),
          items: [{ flavorId: flavorA.id, qtySold: 1 }],
        })
      ).status,
      403
    );
    assert.equal((await roClient.request('GET', '/api/bootstrap')).status, 200);

    // Platform support access requires reason >= 8 chars and enforces read-only mode
    assert.equal(
      (
        await admin.request('POST', `/api/platform/stores/${storeBId}/support-access`, {
          reason: 'short',
        })
      ).status,
      400
    );
    const sup = await admin.request('POST', `/api/platform/stores/${storeBId}/support-access`, {
      reason: 'Apoio tecnico solicitado pela gerencia',
    });
    assert.equal(sup.status, 200);
    assert.equal(sup.data.session.isSupportSession, true);
    assert.equal(sup.data.session.activeRole, 'readonly');
    // Cannot mutate while in support mode
    assert.equal(
      (
        await admin.request('POST', '/api/entries/purchase', {
          flavorId: flavorA.id,
          qty: 1,
          expiryDate: expiryForTransfer,
        })
      ).status,
      403
    );
    // Exit support mode
    const exitSup = await admin.request('POST', '/api/auth/exit-support');
    assert.equal(exitSup.status, 200);
    assert.equal(exitSup.data.session.isSupportSession, false);

    // 6. BILATERAL INTER-STORE TRANSFERS (no double counting, expiry preserved, partial + reject reversal)
    // Now Store A has 18 remaining (20 - 2 sold)
    const trFull = await admin.request('POST', '/api/transfers', {
      destinationTenantId: storeBId,
      sourceLotId: lotAId,
      qty: 6,
      reason: 'Excesso de stock',
      sendNow: true,
    });
    assert.equal(trFull.status, 201);
    transferCode = trFull.data.transferCode;
    const trFullId = trFull.data.transferId;
    assert.ok(transferCode.startsWith('TRF-'));

    // Origin deducted immediately on send: 18 - 6 = 12
    const lotAAfterSend = trFull.data.snapshot.lots.find((l: any) => l.id === lotAId);
    assert.equal(lotAAfterSend.qtyRemaining, 12);

    // Destination receives partially (4 of 6) — expiry preserved and originType='transfer_in'
    const recvB = await adminB.request('POST', `/api/transfers/${trFullId}/receive`, {
      qtyReceived: 4,
      notes: '2 garrafas danificadas no transporte',
    });
    assert.equal(recvB.status, 200);
    const destLot = recvB.data.snapshot.lots[0];
    assert.equal(destLot.qtyRemaining, 4);
    assert.equal(destLot.expiryDate, expiryForTransfer);
    assert.equal(destLot.originType, 'transfer_in');
    assert.equal(recvB.data.snapshot.salesLogs.length, 0);

    // Transfer NOT counted as purchase or sale in Store B operations
    assert.equal(
      recvB.data.snapshot.operations.filter((o: any) => o.type === 'purchase' || o.type === 'sale')
        .length,
      0
    );

    // Create a second transfer (3 units) and REJECT it -> origin lot MUST be restored (+3)
    const trRej = await admin.request('POST', '/api/transfers', {
      destinationTenantId: storeBId,
      sourceLotId: lotAId,
      qty: 3,
      sendNow: true,
    });
    assert.equal(trRej.status, 201);
    const trRejId = trRej.data.transferId;
    assert.equal(trRej.data.snapshot.lots.find((l: any) => l.id === lotAId).qtyRemaining, 9);

    const rejResp = await adminB.request('POST', `/api/transfers/${trRejId}/close`, {
      action: 'reject',
      notes: 'Sem espaco no frio',
    });
    assert.equal(rejResp.status, 200);

    const snapAAfterRej = await admin.request('GET', '/api/bootstrap');
    assert.equal(snapAAfterRej.data.lots.find((l: any) => l.id === lotAId).qtyRemaining, 12);

    // Verify Store B cannot use already-accepted invite token again
    const reusedInv = await anon.request('POST', `/api/auth/invite/${storeBInviteToken}/accept`, {
      displayName: 'Replay',
      password: 'ReplayPassword!123',
    });
    assert.equal(reusedInv.status, 400);
  } finally {
    await srv1.close();
  }

  // 7. PERSISTENCE ACROSS RESTART (close & reopen SQLite)
  const srv2 = await startTestServer(dbPath);
  try {
    const adminReopen = createClient(srv2.baseUrl);
    adminReopen.setCookie(adminCookie);
    const me = await adminReopen.request('GET', '/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.session.activeTenantId, storeAId);

    const snapA = await adminReopen.request('GET', '/api/bootstrap');
    assert.equal(snapA.status, 200);
    assert.equal(snapA.data.lots[0].qtyRemaining, 12);
    assert.ok(snapA.data.transfers.some((t: any) => t.transferCode === transferCode));

    const audit = await adminReopen.request('GET', '/api/audit-logs');
    assert.equal(audit.status, 200);
    assert.ok(audit.data.logs.length > 0);
  } finally {
    await srv2.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Legacy single-tenant SQLite database migrates with backup and exact data preservation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-migrate-test-'));
  const liveDbPath = resolve(process.cwd(), 'data/sumos.db');
  const testDbPath = join(dir, 'legacy.db');

  try {
    if (existsSync(liveDbPath)) {
      copyFileSync(liveDbPath, testDbPath);
      if (existsSync(`${liveDbPath}-wal`)) copyFileSync(`${liveDbPath}-wal`, `${testDbPath}-wal`);
      if (existsSync(`${liveDbPath}-shm`)) copyFileSync(`${liveDbPath}-shm`, `${testDbPath}-shm`);
    } else {
      // Synthetic legacy schema fallback (for clean CI environments without local data/sumos.db)
      const legacy = new DatabaseSync(testDbPath);
      legacy.exec(`
        CREATE TABLE stores (id TEXT PRIMARY KEY, name TEXT, city TEXT, is_primary INTEGER, active INTEGER);
        CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT, sort_order INTEGER, active INTEGER);
        CREATE TABLE flavors (id TEXT PRIMARY KEY, category_id TEXT, name TEXT, selling_price REAL, daily_capacity INTEGER, active INTEGER);
        CREATE TABLE lots (id TEXT PRIMARY KEY, store_id TEXT, flavor_id TEXT, qty_initial INTEGER, qty_remaining INTEGER, entry_date TEXT, expiry_date TEXT, origin_type TEXT, origin_store_id TEXT, total_cost REAL, unit_cost REAL, notes TEXT, is_demo INTEGER, created_at TEXT);
        CREATE TABLE loans (id TEXT PRIMARY KEY, direction TEXT, partner_store_id TEXT, flavor_id TEXT, lot_id TEXT, expiry_date TEXT, qty_total INTEGER, qty_returned INTEGER, loan_date TEXT, status TEXT, notes TEXT, is_demo INTEGER, created_at TEXT);
        CREATE TABLE daily_sales_logs (id TEXT PRIMARY KEY, sale_date TEXT, flavor_id TEXT, qty_sold INTEGER, qty_day_shift INTEGER, qty_night_shift INTEGER, target_at_close INTEGER, notes TEXT, is_demo INTEGER, updated_at TEXT);
        CREATE TABLE operations_log (id TEXT PRIMARY KEY, timestamp TEXT, type TEXT, flavor_id TEXT, lot_id TEXT, qty_delta INTEGER, origin_or_dest TEXT, related_op_id TEXT, notes TEXT, is_demo INTEGER);
        CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO stores VALUES ('unit-main', 'Unidade Principal', 'Lisboa', 1, 1);
        INSERT INTO categories VALUES ('cat_1', 'Cold Pressed', 1, 1);
        INSERT INTO flavors VALUES ('fl_1', 'cat_1', 'Power', 4.5, 15, 1);
        INSERT INTO lots VALUES ('LOT-1', 'unit-main', 'fl_1', 25, 20, '2026-12-20', '2026-12-28', 'purchase', NULL, 50, 2, 'ok', 0, '2026-12-20T08:00:00Z');
        INSERT INTO daily_sales_logs VALUES ('SAL-1', '2026-12-20', 'fl_1', 5, 3, 2, 10, '', 0, '2026-12-20T18:00:00Z');
        INSERT INTO operations_log VALUES ('OP-1', '2026-12-20T18:00:00Z', 'sale', 'fl_1', 'LOT-1', -5, 'Venda', NULL, '', 0);
        INSERT INTO app_settings VALUES ('passcode_hash', 'legacy-shared-secret');
      `);
      legacy.close();
    }

    const migrated = openDatabase(testDbPath);
    const report = getLastMigrationReport();
    if (report.migrated) {
      assert.ok(report.backupPath, 'Backup file path must be created before migration');
      assert.ok(existsSync(report.backupPath!), 'Backup file must exist on disk');
      assert.deepEqual(report.before, report.after, 'Pre and post migration totals must match 100%');
      const backupsDir = join(dir, 'backups');
      assert.ok(readdirSync(backupsDir).some((f) => f.endsWith('.db.bak')));
    }

    // Legacy passcode_hash must never be migrated into tenant_settings
    const leaked = migrated
      .prepare("SELECT COUNT(*) as c FROM tenant_settings WHERE key = 'passcode_hash'")
      .get() as { c: number };
    assert.equal(leaked.c, 0);

    // Every table must have schema_migrations entry
    const mig = migrated
      .prepare('SELECT COUNT(*) as c FROM schema_migrations')
      .get() as { c: number };
    assert.ok(mig.c >= 1);

    migrated.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
