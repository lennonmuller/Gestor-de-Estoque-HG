import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import type { Server } from 'node:http';
import { openDatabase } from './db';
import { runExpiryWriteOffForTenant } from './expiry';
import { createApiRouter } from './routes';
import { todayIsoInTimezone } from '../src/domain/fefo';
import { computeLossReportMetrics } from '../src/domain/reports';

interface HttpClient {
  request: (
    method: string,
    path: string,
    body?: unknown
  ) => Promise<{ status: number; data: Record<string, any> }>;
}

function createClient(baseUrl: string): HttpClient {
  let cookie: string | null = null;
  return {
    async request(method, path, body) {
      const headers: Record<string, string> = {};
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
        if (pair && pair.endsWith('=')) cookie = null;
        else if (pair) cookie = pair;
      }

      let data: Record<string, any> = {};
      try {
        data = (await res.json()) as Record<string, any>;
      } catch {
        // non-json
      }
      return { status: res.status, data };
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
  return {
    db,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    },
  };
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

test('Scenarios A–F: automated expiry write-off, transfers, idempotency, missing cost, and tenant isolation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-losses-test-'));
  let srv: Awaited<ReturnType<typeof startTestServer>> | null = null;
  t.after(async () => {
    try {
      await srv?.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  srv = await startTestServer(join(dir, 'losses.db'));

  const adminA = createClient(srv.baseUrl);
  const boot = await adminA.request('POST', '/api/auth/bootstrap', {
    email: 'owner@example.test',
    password: 'StrongPassword!123',
    displayName: 'Owner',
    storeName: 'Unidade A',
    storeLocation: 'Lisboa',
  });
  assert.equal(boot.status, 201);
  const storeAId: string = boot.data.session.activeTenantId;

  // Create Store B
  const createB = await adminA.request('POST', '/api/platform/stores', {
    name: 'Unidade B',
    location: 'Porto',
    internalCode: 'HG-B',
    isDemo: false,
  });
  assert.equal(createB.status, 201);
  const storeBId: string = createB.data.id;

  const invB = await adminA.request('POST', `/api/platform/stores/${storeBId}/invite`, {
    email: 'admin.b@example.test',
    role: 'admin',
  });
  const tokenB = decodeURIComponent(invB.data.invitePath.split('invite=')[1]);
  const adminB = createClient(srv.baseUrl);
  assert.equal(
    (
      await adminB.request('POST', `/api/auth/invite/${tokenB}/accept`, {
        displayName: 'Admin B',
        password: 'BetaPassword!123',
      })
    ).status,
    200
  );

  // Create operator in Store A for RBAC test
  const invOp = await adminA.request('POST', '/api/users/invite', {
    email: 'op.a@example.test',
    role: 'operator',
  });
  const opToken = decodeURIComponent(invOp.data.invitePath.split('invite=')[1]);
  const opClient = createClient(srv.baseUrl);
  assert.equal(
    (
      await opClient.request('POST', `/api/auth/invite/${opToken}/accept`, {
        displayName: 'Operador A',
        password: 'OpPassword!123',
      })
    ).status,
    200
  );

  const today = todayIsoInTimezone('Europe/Lisbon');
  const yesterday = addDays(today, -1);
  const fiveDaysAgo = addDays(today, -5);
  const inTenDays = addDays(today, 10);

  const snapA0 = await adminA.request('GET', '/api/bootstrap');
  const flavorA = snapA0.data.flavors[0];
  const flavorA2 = snapA0.data.flavors[1];
  const flavorA3 = snapA0.data.flavors[2];
  const snapB0 = await adminB.request('GET', '/api/bootstrap');
  const flavorB = snapB0.data.flavors[0];

  // --- Scenario A: 30 init, 22 sold, expires -> 8 written off ---
  const purA = await adminA.request('POST', '/api/entries/purchase', {
    flavorId: flavorA.id,
    qty: 30,
    expiryDate: addDays(today, 2),
    totalCost: 60, // unit_cost = 2.00
    notes: 'Lote cenário A',
  });
  assert.equal(purA.status, 201);
  const lotAId = purA.data.lotId;

  const saleA = await adminA.request('POST', '/api/sales/daily', {
    saleDate: today,
    items: [{ flavorId: flavorA.id, qtySold: 22 }],
  });
  assert.equal(saleA.status, 201);

  // --- Scenario B: 30 init, 30 sold, expires -> 0 loss ---
  const purB = await adminA.request('POST', '/api/entries/purchase', {
    flavorId: flavorA2.id,
    qty: 30,
    expiryDate: addDays(today, 2),
    totalCost: 45,
    notes: 'Lote cenário B',
  });
  assert.equal(purB.status, 201);
  const lotBId = purB.data.lotId;

  const saleB = await adminA.request('POST', '/api/sales/daily', {
    saleDate: today,
    items: [{ flavorId: flavorA2.id, qtySold: 30 }],
  });
  assert.equal(saleB.status, 201);

  // --- Scenario C: 30 init, 10 transferred out, 15 sold, 5 remaining, expires -> 5 written off at origin ---
  const purC = await adminA.request('POST', '/api/entries/purchase', {
    flavorId: flavorA3.id,
    qty: 30,
    expiryDate: addDays(today, 3),
    totalCost: 75, // unit_cost = 2.50
    notes: 'Lote cenário C',
  });
  assert.equal(purC.status, 201);
  const lotCId = purC.data.lotId;

  const trC = await adminA.request('POST', '/api/transfers', {
    destinationTenantId: storeBId,
    sourceLotId: lotCId,
    qty: 10,
    sendNow: true,
  });
  assert.equal(trC.status, 201);

  const saleC = await adminA.request('POST', '/api/sales/daily', {
    saleDate: today,
    items: [{ flavorId: flavorA3.id, qtySold: 15 }],
  });
  assert.equal(saleC.status, 201);

  // Now simulate passage of time: lots A, B, and C all expire on yesterday simultaneously
  srv.db.prepare('UPDATE lots SET expiry_date = ? WHERE id IN (?, ?, ?)').run(yesterday, lotAId, lotBId, lotCId);

  // --- Scenario E: Missing unit_cost (null) -> qty counted, financial loss null (never retail selling_price!) ---
  const lotEId = 'LOT-NO-COST-E';
  srv.db
    .prepare(
      `INSERT INTO lots (
        id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
        origin_type, origin_store_id, total_cost, unit_cost, notes, status,
        qty_expired_written_off, expired_at, is_demo, created_at
      ) VALUES (?, ?, ?, 7, 7, ?, ?, 'purchase', NULL, NULL, NULL, 'Sem custo', 'active', 0, NULL, 0, ?)`
    )
    .run(lotEId, storeAId, flavorA.id, fiveDaysAgo, yesterday, new Date().toISOString());

  // --- Scenario F: Store B also has an expired lot -> strictly isolated ---
  const lotFId = 'LOT-STORE-B-EXP';
  srv.db
    .prepare(
      `INSERT INTO lots (
        id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
        origin_type, origin_store_id, total_cost, unit_cost, notes, status,
        qty_expired_written_off, expired_at, is_demo, created_at
      ) VALUES (?, ?, ?, 4, 4, ?, ?, 'purchase', NULL, 12, 3, 'Expirado B', 'active', 0, NULL, 0, ?)`
    )
    .run(lotFId, storeBId, flavorB.id, fiveDaysAgo, yesterday, new Date().toISOString());

  // Run expiry write-off for Store A — Scenario D: run 3 times for idempotency!
  const run1 = runExpiryWriteOffForTenant(srv.db, storeAId, {
    refDateOverride: today,
    trigger: 'test_1',
  });
  const run2 = runExpiryWriteOffForTenant(srv.db, storeAId, {
    refDateOverride: today,
    trigger: 'test_2',
  });
  const run3 = runExpiryWriteOffForTenant(srv.db, storeAId, {
    refDateOverride: today,
    trigger: 'test_3',
  });

  assert.equal(run1.status, 'success');
  assert.equal(run1.lotsProcessed, 3); // A, C, E (NOT B which had 0 remaining)
  assert.equal(run1.unitsWrittenOff, 8 + 5 + 7); // 20
  assert.equal(run2.lotsProcessed, 0);
  assert.equal(run2.unitsWrittenOff, 0);
  assert.equal(run3.lotsProcessed, 0);
  assert.equal(run3.unitsWrittenOff, 0);

  // Verify DB states for Scenarios A, B, C, D, E
  const lotARow = srv.db.prepare('SELECT qty_remaining, status, qty_expired_written_off FROM lots WHERE id = ?').get(lotAId) as any;
  assert.equal(lotARow.qty_remaining, 0);
  assert.equal(lotARow.status, 'expired_closed');
  assert.equal(lotARow.qty_expired_written_off, 8);

  const lotBRow = srv.db.prepare('SELECT qty_remaining, status, qty_expired_written_off FROM lots WHERE id = ?').get(lotBId) as any;
  assert.equal(lotBRow.qty_remaining, 0);
  assert.equal(lotBRow.status, 'depleted');
  assert.equal(lotBRow.qty_expired_written_off, 0);

  const lotCRow = srv.db.prepare('SELECT qty_remaining, status, qty_expired_written_off FROM lots WHERE id = ?').get(lotCId) as any;
  assert.equal(lotCRow.qty_remaining, 0);
  assert.equal(lotCRow.status, 'expired_closed');
  assert.equal(lotCRow.qty_expired_written_off, 5);

  const lossesA = await adminA.request('GET', '/api/losses');
  assert.equal(lossesA.status, 200);
  const lossRowsA: any[] = lossesA.data.losses;
  assert.equal(lossRowsA.length, 3);

  const lossA = lossRowsA.find((l) => l.lotId === lotAId);
  assert.equal(lossA.qtyLost, 8);
  assert.equal(lossA.unitCost, 2);
  assert.equal(lossA.totalEstimatedLoss, 16);
  assert.equal(lossA.reason, 'expiry');
  assert.equal(lossA.source, 'auto_expiry');

  const lossC = lossRowsA.find((l) => l.lotId === lotCId);
  assert.equal(lossC.qtyLost, 5);
  assert.equal(lossC.unitCost, 2.5);
  assert.equal(lossC.totalEstimatedLoss, 12.5);

  const lossE = lossRowsA.find((l) => l.lotId === lotEId);
  assert.equal(lossE.qtyLost, 7);
  assert.equal(lossE.unitCost, null);
  assert.equal(lossE.totalEstimatedLoss, null);

  // Ensure retail price is NEVER substituted for missing cost in domain report metrics
  const onlyMissingMetrics = computeLossReportMetrics({
    categories: snapA0.data.categories,
    flavors: snapA0.data.flavors,
    lots: [],
    salesLogs: [],
    losses: [lossE],
    refDate: today,
  });
  assert.equal(onlyMissingMetrics.totalLostQty, 7);
  assert.equal(onlyMissingMetrics.estimatedFinancialLoss, null);
  assert.equal(onlyMissingMetrics.hasAnyCostedLoss, false);

  // Scenario F: Store B runs its own check and sees ONLY Store B losses
  const checkB = await adminB.request('POST', '/api/losses/run-check');
  assert.equal(checkB.status, 200);
  assert.equal(checkB.data.summary.lotsProcessed, 1);
  assert.equal(checkB.data.summary.unitsWrittenOff, 4);

  const lossesB = await adminB.request('GET', '/api/losses');
  assert.equal(lossesB.status, 200);
  assert.equal(lossesB.data.losses.length, 1);
  assert.equal(lossesB.data.losses[0].lotId, lotFId);

  // --- Manual loss & RBAC + Auditable Reversal ---
  const purFresh = await adminA.request('POST', '/api/entries/purchase', {
    flavorId: flavorA.id,
    qty: 10,
    expiryDate: inTenDays,
    totalCost: 20, // €2/un.
    notes: 'Lote fresco',
  });
  assert.equal(purFresh.status, 201);
  const freshLotId = purFresh.data.lotId;

  // Operator is forbidden from recording manual loss
  const opManual = await opClient.request('POST', '/api/losses/manual', {
    lotId: freshLotId,
    qty: 1,
    reason: 'damage',
    notes: 'Garrafa partida',
  });
  assert.equal(opManual.status, 403);

  // Admin records manual loss of 3 units
  const manLoss = await adminA.request('POST', '/api/losses/manual', {
    lotId: freshLotId,
    qty: 3,
    reason: 'damage',
    notes: 'Queda na câmara fria',
  });
  assert.equal(manLoss.status, 201);
  const manLossId = manLoss.data.lossId;
  const freshAfterLoss = manLoss.data.snapshot.lots.find((l: any) => l.id === freshLotId);
  assert.equal(freshAfterLoss.qtyRemaining, 7);

  // Raw /operations/correct MUST be blocked on loss operations
  const blockCorrect = await adminA.request('POST', '/api/operations/correct', {
    operationId: manLoss.data.opId,
    reason: 'Tentativa indevida de correção direta',
  });
  assert.equal(blockCorrect.status, 400);

  // Reverse the fresh manual loss -> row kept as 'reversed', stock restored to 10
  const revFresh = await adminA.request('POST', `/api/losses/${manLossId}/reverse`, {
    reason: 'Garrafas intactas recuperadas na conferência',
  });
  assert.equal(revFresh.status, 200);
  const freshAfterRev = revFresh.data.snapshot.lots.find((l: any) => l.id === freshLotId);
  assert.equal(freshAfterRev.qtyRemaining, 10);
  const manLossRow = revFresh.data.snapshot.losses.find((l: any) => l.id === manLossId);
  assert.equal(manLossRow.status, 'reversed');

  // Reverse an EXPIRED auto loss -> row marked 'reversed', lot stays expired_closed with qtyRemaining = 0!
  const revExp = await adminA.request('POST', `/api/losses/${lossA.id}/reverse`, {
    reason: 'Ajuste contabilístico auditado',
  });
  assert.equal(revExp.status, 200);
  const lotAAfterRev = revExp.data.snapshot.lots.find((l: any) => l.id === lotAId);
  assert.equal(lotAAfterRev.qtyRemaining, 0);
  assert.equal(lotAAfterRev.status, 'expired_closed');

  // Attempting to reverse twice must fail
  const revAgain = await adminA.request('POST', `/api/losses/${lossA.id}/reverse`, {
    reason: 'Duplo estorno deve falhar',
  });
  assert.equal(revAgain.status, 400);

  // Unique partial index protects DB from duplicate active auto_expiry loss even directly
  assert.throws(() => {
    srv.db
      .prepare(
        `INSERT INTO inventory_losses (
          id, tenant_id, lot_id, category_id, category_name_snapshot, flavor_id,
          flavor_name_snapshot, qty_lost, expiry_date, write_off_date, reason, source,
          unit_cost, total_estimated_loss, notes, status, is_demo, created_at
        ) VALUES ('DUP-1', ?, ?, NULL, '', ?, 'Test', 1, ?, ?, 'expiry', 'auto_expiry', NULL, NULL, 'dup', 'active', 0, ?)`
      )
      .run(storeAId, lotCId, flavorA3.id, yesterday, today, new Date().toISOString());
  });
});

test('Timezone rollover and v2 pre-losses migration preserve existing data cleanly', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hg-tz-mig-test-'));
  let migrated: DatabaseSync | null = null;
  t.after(() => {
    try {
      migrated?.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Check timezone formatting handles UTC vs Pacific/Lisbon cleanly
  const sampleInstant = new Date('2026-12-27T00:30:00Z');
  assert.equal(todayIsoInTimezone('Europe/Lisbon', sampleInstant), '2026-12-27');
  assert.equal(todayIsoInTimezone('Atlantic/Azores', sampleInstant), '2026-12-26');
  assert.equal(todayIsoInTimezone('America/Sao_Paulo', sampleInstant), '2026-12-26');

  // Build a synthetic pre-losses v2 database (without inventory_losses / stores.timezone / expiry_writeoff check)
  const dbPath = join(dir, 'v2-pre-losses.db');
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations VALUES ('20261226_001_multitenant_v2', '2026-12-26T10:00:00Z');
    CREATE TABLE stores (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
      internal_code TEXT NOT NULL DEFAULT '', contact_email TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
      is_demo INTEGER NOT NULL DEFAULT 0, is_primary INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE categories (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE flavors (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, category_id TEXT NOT NULL,
      name TEXT NOT NULL, selling_price REAL, daily_capacity INTEGER NOT NULL DEFAULT 15,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE lots (
      id TEXT PRIMARY KEY, store_id TEXT NOT NULL, flavor_id TEXT NOT NULL,
      qty_initial INTEGER NOT NULL, qty_remaining INTEGER NOT NULL,
      entry_date TEXT NOT NULL, expiry_date TEXT NOT NULL, origin_type TEXT NOT NULL,
      origin_store_id TEXT, origin_transfer_id TEXT, total_cost REAL, unit_cost REAL,
      notes TEXT NOT NULL DEFAULT '', is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE operations_log (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, timestamp TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN (
        'purchase','loan_in','sale','loan_out','return_in','return_out',
        'transfer_out','transfer_in','transfer_reversal','correction'
      )),
      flavor_id TEXT NOT NULL, lot_id TEXT, qty_delta INTEGER NOT NULL,
      origin_or_dest TEXT NOT NULL DEFAULT '', related_op_id TEXT, actor_user_id TEXT,
      notes TEXT NOT NULL DEFAULT '', is_demo INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO stores VALUES ('s1', 's1', 'Loja Teste', 'Lisboa', 'Lisboa', 'LT1', '', '', 'active', 0, 1, 1, '2026-12-01', '2026-12-01');
    INSERT INTO categories VALUES ('c1', 's1', 'Cold Pressed', 1, 1);
    INSERT INTO flavors VALUES ('f1', 's1', 'c1', 'Power', 5.25, 15, 1);
    INSERT INTO lots VALUES ('L1', 's1', 'f1', 10, 4, '2026-12-20', '2026-12-22', 'purchase', NULL, NULL, 20, 2, 'ok', 0, '2026-12-20T08:00:00Z');
    INSERT INTO operations_log VALUES ('OP1', 's1', '2026-12-20T08:00:00Z', 'purchase', 'f1', 'L1', 10, 'Compra', NULL, NULL, '', 0);
  `);
  legacy.close();

  migrated = openDatabase(dbPath);

  // Existing operation row must be preserved intact
  const opCount = migrated.prepare('SELECT COUNT(*) as c FROM operations_log').get() as { c: number };
  assert.equal(opCount.c, 1);

  // Automatic expiry write-off should run cleanly using the rebuilt operations_log CHECK constraint
  const summary = runExpiryWriteOffForTenant(migrated, 's1', {
    refDateOverride: '2026-12-26',
    trigger: 'post_migration',
  });
  assert.equal(summary.status, 'success');
  assert.equal(summary.lotsProcessed, 1);
  assert.equal(summary.unitsWrittenOff, 4);

  const opCountAfter = migrated.prepare('SELECT COUNT(*) as c FROM operations_log').get() as { c: number };
  assert.equal(opCountAfter.c, 2);

  const lossRow = migrated
    .prepare('SELECT qty_lost, total_estimated_loss, reason FROM inventory_losses WHERE lot_id = ?')
    .get('L1') as any;
  assert.equal(lossRow.qty_lost, 4);
  assert.equal(lossRow.total_estimated_loss, 8);
  assert.equal(lossRow.reason, 'expiry');
});
