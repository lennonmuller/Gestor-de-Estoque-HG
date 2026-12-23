import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { allocateFefo, todayIsoDate } from '../src/domain/fefo';
import { computeDailyTargets } from '../src/domain/targets';
import type {
  AppSettings,
  AppSnapshot,
  DailySalesLog,
  JuiceLot,
  LoanRecord,
  OperationRecord,
  ProductCategory,
  ProductFlavor,
  StoreUnit,
} from '../src/domain/types';
import {
  clearStorePasscode,
  createSessionToken,
  extractBearerToken,
  getEnvPasscode,
  isAuthRequired,
  isValidToken,
  requireAuthMiddleware,
  revokeSessionToken,
  setStorePasscode,
  verifyStorePasscode,
} from './auth';
import { getSetting, setSetting } from './db';
import { clearDemoData, DEFAULT_CATEGORY_PRICES, ensureBaseCatalog, seedDemoData } from './seed';

function shortId(prefix: string): string {
  return `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function readSnapshot(db: DatabaseSync): AppSnapshot {
  const stores = (
    db.prepare('SELECT id, name, city, is_primary, active FROM stores ORDER BY is_primary DESC, name ASC').all() as Array<{
      id: string;
      name: string;
      city: string;
      is_primary: number;
      active: number;
    }>
  ).map((r): StoreUnit => ({
    id: r.id,
    name: r.name,
    city: r.city,
    isPrimary: r.is_primary === 1,
    active: r.active === 1,
  }));

  const categories = (
    db.prepare('SELECT id, name, sort_order, active FROM categories ORDER BY sort_order ASC, name ASC').all() as Array<{
      id: string;
      name: string;
      sort_order: number;
      active: number;
    }>
  ).map((r): ProductCategory => ({
    id: r.id,
    name: r.name,
    sortOrder: r.sort_order,
    active: r.active === 1,
  }));

  const flavors = (
    db.prepare('SELECT id, category_id, name, selling_price, daily_capacity, active FROM flavors ORDER BY name ASC').all() as Array<{
      id: string;
      category_id: string;
      name: string;
      selling_price: number | null;
      daily_capacity: number;
      active: number;
    }>
  ).map((r): ProductFlavor => ({
    id: r.id,
    categoryId: r.category_id,
    name: r.name,
    sellingPrice: r.selling_price,
    dailyCapacity: r.daily_capacity,
    active: r.active === 1,
  }));

  const lots = (
    db.prepare('SELECT * FROM lots ORDER BY expiry_date ASC, entry_date ASC, id ASC').all() as Array<{
      id: string;
      store_id: string;
      flavor_id: string;
      qty_initial: number;
      qty_remaining: number;
      entry_date: string;
      expiry_date: string;
      origin_type: 'purchase' | 'loan_in' | 'return_in';
      origin_store_id: string | null;
      total_cost: number | null;
      unit_cost: number | null;
      notes: string;
      is_demo: number;
      created_at: string;
    }>
  ).map((r): JuiceLot => ({
    id: r.id,
    storeId: r.store_id,
    flavorId: r.flavor_id,
    qtyInitial: r.qty_initial,
    qtyRemaining: r.qty_remaining,
    entryDate: r.entry_date,
    expiryDate: r.expiry_date,
    originType: r.origin_type,
    originStoreId: r.origin_store_id,
    totalCost: r.total_cost,
    unitCost: r.unit_cost,
    notes: r.notes,
    isDemo: r.is_demo === 1,
    createdAt: r.created_at,
  }));

  const loans = (
    db.prepare('SELECT * FROM loans ORDER BY loan_date DESC, created_at DESC').all() as Array<{
      id: string;
      direction: 'owed_by_us' | 'owed_to_us';
      partner_store_id: string;
      flavor_id: string;
      lot_id: string | null;
      expiry_date: string;
      qty_total: number;
      qty_returned: number;
      loan_date: string;
      status: 'open' | 'partial' | 'settled';
      notes: string;
      is_demo: number;
      created_at: string;
    }>
  ).map((r): LoanRecord => ({
    id: r.id,
    direction: r.direction,
    partnerStoreId: r.partner_store_id,
    flavorId: r.flavor_id,
    lotId: r.lot_id,
    expiryDate: r.expiry_date,
    qtyTotal: r.qty_total,
    qtyReturned: r.qty_returned,
    loanDate: r.loan_date,
    status: r.status,
    notes: r.notes,
    isDemo: r.is_demo === 1,
    createdAt: r.created_at,
  }));

  const salesLogs = (
    db.prepare('SELECT * FROM daily_sales_logs ORDER BY sale_date DESC, flavor_id ASC').all() as Array<{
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
  ).map((r): DailySalesLog => ({
    id: r.id,
    saleDate: r.sale_date,
    flavorId: r.flavor_id,
    qtySold: r.qty_sold,
    qtyDayShift: r.qty_day_shift,
    qtyNightShift: r.qty_night_shift,
    targetAtClose: r.target_at_close,
    notes: r.notes,
    isDemo: r.is_demo === 1,
    updatedAt: r.updated_at,
  }));

  const operations = (
    db.prepare('SELECT * FROM operations_log ORDER BY timestamp DESC, id DESC').all() as Array<{
      id: string;
      timestamp: string;
      type: OperationRecord['type'];
      flavor_id: string;
      lot_id: string | null;
      qty_delta: number;
      origin_or_dest: string;
      related_op_id: string | null;
      notes: string;
      is_demo: number;
    }>
  ).map((r): OperationRecord => ({
    id: r.id,
    timestamp: r.timestamp,
    type: r.type,
    flavorId: r.flavor_id,
    lotId: r.lot_id,
    qtyDelta: r.qty_delta,
    originOrDest: r.origin_or_dest,
    relatedOpId: r.related_op_id,
    notes: r.notes,
    isDemo: r.is_demo === 1,
  }));

  const cfg = getSetting<Omit<AppSettings, 'authEnabled'>>(db, 'config', {
    primaryStoreId: 'bairro-azul',
    shiftSplitDayPct: 60,
    shiftSplitNightPct: 40,
    alertThresholds: { criticalDays: 1, warningDays: 3, attentionDays: 7 },
  });

  return {
    stores,
    categories,
    flavors,
    lots,
    loans,
    salesLogs,
    operations,
    settings: {
      ...cfg,
      authEnabled: isAuthRequired(db),
    },
  };
}

function isIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

export function createApiRouter(db: DatabaseSync): Router {
  const router = Router();

  // Public auth status & login/claim routes
  router.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/auth/status', (req, res) => {
    const required = isAuthRequired(db);
    const token = extractBearerToken(req);
    const authenticated = !required || isValidToken(token);
    res.json({
      authRequired: required,
      authenticated,
      envManaged: getEnvPasscode().length > 0,
    });
  });

  router.post('/auth/login', (req, res) => {
    const { passcode } = req.body ?? {};
    if (typeof passcode !== 'string' || !passcode.trim()) {
      return res.status(400).json({ error: 'Introduza o código de acesso.' });
    }
    if (!isAuthRequired(db)) {
      return res.status(400).json({ error: 'Acesso privado não está configurado.' });
    }
    if (!verifyStorePasscode(db, passcode.trim())) {
      return res.status(401).json({ error: 'Código de acesso inválido.' });
    }
    const token = createSessionToken();
    res.json({ token, authenticated: true });
  });

  router.post('/auth/claim', (req, res) => {
    if (isAuthRequired(db)) {
      return res.status(409).json({ error: 'O código de acesso já foi definido.' });
    }
    const { passcode } = req.body ?? {};
    if (typeof passcode !== 'string' || passcode.trim().length < 4) {
      return res.status(400).json({ error: 'O código de acesso deve ter pelo menos 4 caracteres.' });
    }
    setStorePasscode(db, passcode.trim());
    const token = createSessionToken();
    res.json({ token, authenticated: true, authRequired: true });
  });

  router.post('/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) revokeSessionToken(token);
    res.json({ ok: true });
  });

  // Protect all operational routes below when auth is enabled
  router.use(requireAuthMiddleware(db));

  router.post('/auth/disable', (_req, res) => {
    if (getEnvPasscode().length > 0) {
      return res.status(400).json({
        error: 'O código é gerido pela variável de ambiente STORE_ACCESS_CODE.',
      });
    }
    clearStorePasscode(db);
    res.json({ ok: true, authRequired: false });
  });

  router.get('/bootstrap', (_req, res) => {
    res.json(readSnapshot(db));
  });

  // A. Purchase Entry
  router.post('/entries/purchase', (req, res) => {
    const { flavorId, qty, expiryDate, entryDate, totalCost, notes } = req.body ?? {};
    const parsedQty = Number(qty);
    if (typeof flavorId !== 'string' || !Number.isInteger(parsedQty) || parsedQty <= 0) {
      return res.status(400).json({ error: 'Sabor e quantidade inteira positiva são obrigatórios.' });
    }
    if (!isIsoDate(expiryDate) || !isIsoDate(entryDate)) {
      return res.status(400).json({ error: 'Datas de entrada e validade inválidas.' });
    }

    const flavor = db.prepare('SELECT id, name FROM flavors WHERE id = ?').get(flavorId) as
      | { id: string; name: string }
      | undefined;
    if (!flavor) {
      return res.status(404).json({ error: 'Sabor não encontrado.' });
    }

    let cleanTotalCost: number | null = null;
    let cleanUnitCost: number | null = null;
    if (totalCost !== undefined && totalCost !== null && totalCost !== '') {
      const n = Number(totalCost);
      if (!Number.isFinite(n) || n < 0) {
        return res.status(400).json({ error: 'Valor total da compra inválido.' });
      }
      cleanTotalCost = Number(n.toFixed(2));
      cleanUnitCost = Number((cleanTotalCost / parsedQty).toFixed(4));
    }

    const lotId = `LOT-${entryDate.replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const opId = shortId('OP');
    const ts = nowIso();
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO lots (
          id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
          origin_type, origin_store_id, total_cost, unit_cost, notes, is_demo, created_at
        ) VALUES (?, 'bairro-azul', ?, ?, ?, ?, ?, 'purchase', NULL, ?, ?, ?, 0, ?)
      `).run(lotId, flavorId, parsedQty, parsedQty, entryDate, expiryDate, cleanTotalCost, cleanUnitCost, cleanNotes, ts);

      db.prepare(`
        INSERT INTO operations_log (
          id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
        ) VALUES (?, ?, 'purchase', ?, ?, ?, 'Compra Direta', NULL, ?, 0)
      `).run(opId, ts, flavorId, lotId, parsedQty, cleanNotes || `Compra de ${parsedQty} un. (Val. ${expiryDate})`);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(201).json({ lotId, opId, snapshot: readSnapshot(db) });
  });

  // B. Incoming Loan Entry
  router.post('/entries/loan-in', (req, res) => {
    const { partnerStoreId, flavorId, qty, expiryDate, entryDate, notes } = req.body ?? {};
    const parsedQty = Number(qty);
    if (typeof partnerStoreId !== 'string' || typeof flavorId !== 'string' || !Number.isInteger(parsedQty) || parsedQty <= 0) {
      return res.status(400).json({ error: 'Loja de origem, sabor e quantidade positiva são obrigatórios.' });
    }
    if (!isIsoDate(expiryDate) || !isIsoDate(entryDate)) {
      return res.status(400).json({ error: 'Datas inválidas.' });
    }

    const store = db.prepare('SELECT id, name FROM stores WHERE id = ? AND is_primary = 0').get(partnerStoreId) as
      | { id: string; name: string }
      | undefined;
    if (!store) {
      return res.status(404).json({ error: 'Loja parceira não encontrada.' });
    }

    const flavor = db.prepare('SELECT id FROM flavors WHERE id = ?').get(flavorId);
    if (!flavor) {
      return res.status(404).json({ error: 'Sabor não encontrado.' });
    }

    const lotId = `LOT-EMP-${entryDate.replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
    const loanId = shortId('LN');
    const opId = shortId('OP');
    const ts = nowIso();
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO lots (
          id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
          origin_type, origin_store_id, total_cost, unit_cost, notes, is_demo, created_at
        ) VALUES (?, 'bairro-azul', ?, ?, ?, ?, ?, 'loan_in', ?, NULL, NULL, ?, 0, ?)
      `).run(lotId, flavorId, parsedQty, parsedQty, entryDate, expiryDate, partnerStoreId, cleanNotes, ts);

      db.prepare(`
        INSERT INTO loans (
          id, direction, partner_store_id, flavor_id, lot_id, expiry_date,
          qty_total, qty_returned, loan_date, status, notes, is_demo, created_at
        ) VALUES (?, 'owed_by_us', ?, ?, ?, ?, ?, 0, ?, 'open', ?, 0, ?)
      `).run(loanId, partnerStoreId, flavorId, lotId, expiryDate, parsedQty, entryDate, cleanNotes, ts);

      db.prepare(`
        INSERT INTO operations_log (
          id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
        ) VALUES (?, ?, 'loan_in', ?, ?, ?, ?, ?, ?, 0)
      `).run(opId, ts, flavorId, lotId, parsedQty, store.name, loanId, cleanNotes || `Empréstimo recebido de ${store.name}`);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(201).json({ lotId, loanId, opId, snapshot: readSnapshot(db) });
  });

  // Daily Sales (FEFO deduction + optional edit/correction of existing day report)
  router.post('/sales/daily', (req, res) => {
    const { saleDate, items, notes } = req.body ?? {};
    if (!isIsoDate(saleDate) || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Data de venda e lista de produtos são obrigatórias.' });
    }

    const snap = readSnapshot(db);
    const refDate = todayIsoDate();
    const currentTargets = computeDailyTargets({
      categories: snap.categories,
      flavors: snap.flavors,
      lots: snap.lots,
      salesLogs: snap.salesLogs,
      settings: snap.settings,
      refDate: saleDate > refDate ? refDate : saleDate,
    });
    const targetMap = new Map(currentTargets.map((t) => [t.flavorId, t.dailyTarget]));
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
    const ts = nowIso();

    // Validate all items before applying changes
    const plan: Array<{
      flavorId: string;
      newQty: number;
      oldQty: number;
      delta: number;
      dayShift: number;
      nightShift: number;
      allocations: Array<{ lotId: string; deductQty: number }>;
    }> = [];

    for (const raw of items) {
      const flavorId = String(raw.flavorId || '');
      const newQty = Number(raw.qtySold);
      if (!flavorId || !Number.isInteger(newQty) || newQty < 0) {
        return res.status(400).json({ error: 'Todas as quantidades vendidas devem ser inteiros >= 0.' });
      }
      const existing = snap.salesLogs.find(
        (s) => s.saleDate === saleDate && s.flavorId === flavorId
      );
      const oldQty = existing ? existing.qtySold : 0;
      const delta = newQty - oldQty;

      if (delta === 0 && !existing) continue;
      if (delta === 0 && existing) continue;

      let allocations: Array<{ lotId: string; deductQty: number }> = [];
      if (delta > 0) {
        // Deduct additional units using FEFO against non-expired lots on refDate
        const fefo = allocateFefo(snap.lots, flavorId, delta, refDate);
        if (!fefo.valid) {
          const fl = snap.flavors.find((f) => f.id === flavorId);
          return res.status(400).json({
            error: `${fl?.name || flavorId}: ${fefo.error}`,
          });
        }
        allocations = fefo.allocations.map((a) => ({ lotId: a.lotId, deductQty: a.deductQty }));
      }

      const dayShift =
        raw.qtyDayShift !== undefined && raw.qtyDayShift !== null && raw.qtyDayShift !== ''
          ? Math.max(0, Math.min(newQty, Math.round(Number(raw.qtyDayShift))))
          : Math.round((newQty * snap.settings.shiftSplitDayPct) / 100);
      const nightShift = Math.max(0, newQty - dayShift);

      plan.push({ flavorId, newQty, oldQty, delta, dayShift, nightShift, allocations });
    }

    if (plan.length === 0) {
      return res.status(400).json({ error: 'Nenhuma alteração de venda detetada para guardar.' });
    }

    db.exec('BEGIN');
    try {
      for (const item of plan) {
        if (item.delta > 0) {
          for (const alloc of item.allocations) {
            db.prepare('UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ?').run(
              alloc.deductQty,
              alloc.lotId
            );
            db.prepare(`
              INSERT INTO operations_log (
                id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
              ) VALUES (?, ?, ?, ?, ?, ?, 'Venda Loja Bairro Azul', NULL, ?, 0)
            `).run(
              shortId('OP'),
              ts,
              item.oldQty > 0 ? 'correction' : 'sale',
              item.flavorId,
              alloc.lotId,
              -alloc.deductQty,
              item.oldQty > 0
                ? `Ajuste relatório ${saleDate}: ${item.oldQty} -> ${item.newQty} un. (baixa FEFO)`
                : cleanNotes || `Venda diária ${saleDate} (baixa FEFO)`
            );
          }
        } else if (item.delta < 0) {
          // Restore returned units due to daily report correction
          let toRestore = Math.abs(item.delta);
          const restoreLots = db
            .prepare(
              `SELECT id, qty_initial, qty_remaining FROM lots
               WHERE flavor_id = ? AND qty_remaining < qty_initial
               ORDER BY expiry_date DESC, entry_date DESC`
            )
            .all(item.flavorId) as Array<{ id: string; qty_initial: number; qty_remaining: number }>;

          for (const rl of restoreLots) {
            if (toRestore <= 0) break;
            const room = rl.qty_initial - rl.qty_remaining;
            const addBack = Math.min(room, toRestore);
            if (addBack > 0) {
              db.prepare('UPDATE lots SET qty_remaining = qty_remaining + ? WHERE id = ?').run(
                addBack,
                rl.id
              );
              db.prepare(`
                INSERT INTO operations_log (
                  id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
                ) VALUES (?, ?, 'correction', ?, ?, ?, 'Correção Relatório Vendas', NULL, ?, 0)
              `).run(
                shortId('OP'),
                ts,
                item.flavorId,
                rl.id,
                addBack,
                `Correção relatório ${saleDate}: ${item.oldQty} -> ${item.newQty} un.`
              );
              toRestore -= addBack;
            }
          }
        }

        const existingRow = db
          .prepare('SELECT id, target_at_close FROM daily_sales_logs WHERE sale_date = ? AND flavor_id = ?')
          .get(saleDate, item.flavorId) as { id: string; target_at_close: number | null } | undefined;

        const targetSnapshot =
          existingRow?.target_at_close ?? targetMap.get(item.flavorId) ?? item.newQty;

        if (existingRow) {
          db.prepare(`
            UPDATE daily_sales_logs
            SET qty_sold = ?, qty_day_shift = ?, qty_night_shift = ?, target_at_close = ?, notes = ?, is_demo = 0, updated_at = ?
            WHERE id = ?
          `).run(
            item.newQty,
            item.dayShift,
            item.nightShift,
            targetSnapshot,
            cleanNotes,
            ts,
            existingRow.id
          );
        } else {
          db.prepare(`
            INSERT INTO daily_sales_logs (
              id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
              target_at_close, notes, is_demo, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `).run(
            shortId('SAL'),
            saleDate,
            item.flavorId,
            item.newQty,
            item.dayShift,
            item.nightShift,
            targetSnapshot,
            cleanNotes,
            ts
          );
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(200).json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Outgoing Loan / Transfer to another Lisbon Honest Greens store
  router.post('/loans/out', (req, res) => {
    const { partnerStoreId, flavorId, lotId, qty, loanDate, notes } = req.body ?? {};
    const parsedQty = Number(qty);
    if (
      typeof partnerStoreId !== 'string' ||
      typeof flavorId !== 'string' ||
      typeof lotId !== 'string' ||
      !Number.isInteger(parsedQty) ||
      parsedQty <= 0 ||
      !isIsoDate(loanDate)
    ) {
      return res.status(400).json({ error: 'Preencha todos os campos obrigatórios com quantidade positiva.' });
    }

    const store = db.prepare('SELECT id, name FROM stores WHERE id = ? AND is_primary = 0').get(partnerStoreId) as
      | { id: string; name: string }
      | undefined;
    if (!store) {
      return res.status(404).json({ error: 'Loja de destino não encontrada.' });
    }

    const today = todayIsoDate();
    const lot = db.prepare('SELECT * FROM lots WHERE id = ? AND flavor_id = ?').get(lotId, flavorId) as
      | { id: string; qty_remaining: number; expiry_date: string }
      | undefined;

    if (!lot) {
      return res.status(404).json({ error: 'Lote não encontrado para este sabor.' });
    }
    if (lot.expiry_date < today) {
      return res.status(400).json({ error: 'Não é permitido transferir lotes já vencidos.' });
    }
    if (parsedQty > lot.qty_remaining) {
      return res.status(400).json({
        error: `Quantidade excede o disponível no lote (${lot.qty_remaining} un.).`,
      });
    }

    const loanId = shortId('LN');
    const opId = shortId('OP');
    const ts = nowIso();
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ?').run(parsedQty, lotId);

      db.prepare(`
        INSERT INTO loans (
          id, direction, partner_store_id, flavor_id, lot_id, expiry_date,
          qty_total, qty_returned, loan_date, status, notes, is_demo, created_at
        ) VALUES (?, 'owed_to_us', ?, ?, ?, ?, ?, 0, ?, 'open', ?, 0, ?)
      `).run(loanId, partnerStoreId, flavorId, lotId, lot.expiry_date, parsedQty, loanDate, cleanNotes, ts);

      db.prepare(`
        INSERT INTO operations_log (
          id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
        ) VALUES (?, ?, 'loan_out', ?, ?, ?, ?, ?, ?, 0)
      `).run(opId, ts, flavorId, lotId, -parsedQty, store.name, loanId, cleanNotes || `Empréstimo enviado para ${store.name}`);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(201).json({ loanId, opId, snapshot: readSnapshot(db) });
  });

  // Register Partial or Total Loan Return
  router.post('/loans/return', (req, res) => {
    const { loanId, qtyReturned, returnDate, expiryDate, lotId, notes } = req.body ?? {};
    const parsedQty = Number(qtyReturned);
    if (typeof loanId !== 'string' || !Number.isInteger(parsedQty) || parsedQty <= 0 || !isIsoDate(returnDate)) {
      return res.status(400).json({ error: 'Empréstimo, data e quantidade positiva são obrigatórios.' });
    }

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId) as
      | {
          id: string;
          direction: 'owed_by_us' | 'owed_to_us';
          partner_store_id: string;
          flavor_id: string;
          qty_total: number;
          qty_returned: number;
          status: string;
        }
      | undefined;

    if (!loan) {
      return res.status(404).json({ error: 'Registo de empréstimo não encontrado.' });
    }

    const pending = loan.qty_total - loan.qty_returned;
    if (parsedQty > pending) {
      return res.status(400).json({
        error: `Quantidade excede o saldo pendente (${pending} un.).`,
      });
    }

    const store = db.prepare('SELECT name FROM stores WHERE id = ?').get(loan.partner_store_id) as
      | { name: string }
      | undefined;
    const storeName = store?.name ?? loan.partner_store_id;
    const ts = nowIso();
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
    const newReturned = loan.qty_returned + parsedQty;
    const newStatus = newReturned >= loan.qty_total ? 'settled' : 'partial';

    db.exec('BEGIN');
    try {
      if (loan.direction === 'owed_to_us') {
        // Partner store returns bottles to Bairro Azul -> creates a new traceable lot with its own expiry
        if (!isIsoDate(expiryDate)) {
          db.exec('ROLLBACK');
          return res.status(400).json({ error: 'Informe a data de validade dos produtos devolvidos.' });
        }
        const newLotId = `LOT-RET-${returnDate.replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
        db.prepare(`
          INSERT INTO lots (
            id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
            origin_type, origin_store_id, total_cost, unit_cost, notes, is_demo, created_at
          ) VALUES (?, 'bairro-azul', ?, ?, ?, ?, ?, 'return_in', ?, NULL, NULL, ?, 0, ?)
        `).run(newLotId, loan.flavor_id, parsedQty, parsedQty, returnDate, expiryDate, loan.partner_store_id, cleanNotes, ts);

        db.prepare(`
          INSERT INTO operations_log (
            id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
          ) VALUES (?, ?, 'return_in', ?, ?, ?, ?, ?, ?, 0)
        `).run(
          shortId('OP'),
          ts,
          loan.flavor_id,
          newLotId,
          parsedQty,
          storeName,
          loan.id,
          cleanNotes || `Devolução recebida de ${storeName} (Val. ${expiryDate})`
        );
      } else {
        // Bairro Azul returns bottles we owe -> deducts from selected available non-expired lot
        if (typeof lotId !== 'string' || !lotId) {
          db.exec('ROLLBACK');
          return res.status(400).json({ error: 'Selecione o lote usado para devolução.' });
        }
        const today = todayIsoDate();
        const lot = db.prepare('SELECT id, qty_remaining, expiry_date FROM lots WHERE id = ? AND flavor_id = ?').get(
          lotId,
          loan.flavor_id
        ) as { id: string; qty_remaining: number; expiry_date: string } | undefined;

        if (!lot) {
          db.exec('ROLLBACK');
          return res.status(404).json({ error: 'Lote selecionado não encontrado.' });
        }
        if (lot.expiry_date < today) {
          db.exec('ROLLBACK');
          return res.status(400).json({ error: 'Não é possível devolver um lote já vencido.' });
        }
        if (parsedQty > lot.qty_remaining) {
          db.exec('ROLLBACK');
          return res.status(400).json({
            error: `Lote selecionado tem apenas ${lot.qty_remaining} un. disponíveis.`,
          });
        }

        db.prepare('UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ?').run(parsedQty, lotId);
        db.prepare(`
          INSERT INTO operations_log (
            id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
          ) VALUES (?, ?, 'return_out', ?, ?, ?, ?, ?, ?, 0)
        `).run(
          shortId('OP'),
          ts,
          loan.flavor_id,
          lotId,
          -parsedQty,
          storeName,
          loan.id,
          cleanNotes || `Devolução enviada para ${storeName}`
        );
      }

      db.prepare('UPDATE loans SET qty_returned = ?, status = ? WHERE id = ?').run(
        newReturned,
        newStatus,
        loan.id
      );

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(200).json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Auditable Operation Correction (Rule 15: never silently delete operations)
  router.post('/operations/correct', (req, res) => {
    const { operationId, reason, adjustQty } = req.body ?? {};
    if (typeof operationId !== 'string' || typeof reason !== 'string' || reason.trim().length < 3) {
      return res.status(400).json({ error: 'Informe o ID da operação e o motivo da correção.' });
    }

    const op = db.prepare('SELECT * FROM operations_log WHERE id = ?').get(operationId) as
      | {
          id: string;
          type: string;
          flavor_id: string;
          lot_id: string | null;
          qty_delta: number;
          origin_or_dest: string;
        }
      | undefined;

    if (!op) {
      return res.status(404).json({ error: 'Operação não encontrada.' });
    }
    if (op.type === 'correction') {
      return res.status(400).json({ error: 'Não é possível estornar uma operação de correção.' });
    }

    const parsedAdj =
      adjustQty !== undefined && adjustQty !== null && adjustQty !== ''
        ? Number(adjustQty)
        : -op.qty_delta;

    if (!Number.isInteger(parsedAdj) || parsedAdj === 0) {
      return res.status(400).json({ error: 'Ajuste deve ser um inteiro diferente de zero.' });
    }

    const ts = nowIso();
    db.exec('BEGIN');
    try {
      if (op.lot_id) {
        const lot = db.prepare('SELECT id, qty_initial, qty_remaining FROM lots WHERE id = ?').get(op.lot_id) as
          | { id: string; qty_initial: number; qty_remaining: number }
          | undefined;
        if (lot) {
          const nextRemaining = lot.qty_remaining + parsedAdj;
          if (nextRemaining < 0) {
            db.exec('ROLLBACK');
            return res.status(400).json({
              error: `Correção bloqueada: deixaria o lote ${lot.id} com estoque negativo (${nextRemaining}).`,
            });
          }
          const nextInitial = Math.max(lot.qty_initial, nextRemaining);
          db.prepare('UPDATE lots SET qty_remaining = ?, qty_initial = ? WHERE id = ?').run(
            nextRemaining,
            nextInitial,
            lot.id
          );
        }
      }

      db.prepare(`
        INSERT INTO operations_log (
          id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
        ) VALUES (?, ?, 'correction', ?, ?, ?, ?, ?, ?, 0)
      `).run(
        shortId('OP'),
        ts,
        op.flavor_id,
        op.lot_id,
        parsedAdj,
        op.origin_or_dest,
        op.id,
        `Correção de ${op.id}: ${reason.trim()}`
      );

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.status(200).json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Update Settings (shift split + alert thresholds)
  router.put('/settings', (req, res) => {
    const { shiftSplitDayPct, alertThresholds } = req.body ?? {};
    const dayPct = Number(shiftSplitDayPct);
    if (!Number.isFinite(dayPct) || dayPct < 0 || dayPct > 100) {
      return res.status(400).json({ error: 'Percentagem do turno diurno deve estar entre 0 e 100.' });
    }
    const crit = Number(alertThresholds?.criticalDays);
    const warn = Number(alertThresholds?.warningDays);
    const att = Number(alertThresholds?.attentionDays);
    if (
      !Number.isInteger(crit) || crit < 0 ||
      !Number.isInteger(warn) || warn < crit ||
      !Number.isInteger(att) || att < warn
    ) {
      return res.status(400).json({
        error: 'Os prazos de alerta devem respeitar: Crítico <= Próximo <= Atenção.',
      });
    }

    const current = getSetting<Omit<AppSettings, 'authEnabled'>>(db, 'config', {
      primaryStoreId: 'bairro-azul',
      shiftSplitDayPct: 60,
      shiftSplitNightPct: 40,
      alertThresholds: { criticalDays: 1, warningDays: 3, attentionDays: 7 },
    });

    setSetting(db, 'config', {
      ...current,
      shiftSplitDayPct: Math.round(dayPct),
      shiftSplitNightPct: 100 - Math.round(dayPct),
      alertThresholds: { criticalDays: crit, warningDays: warn, attentionDays: att },
    });

    res.json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Catalog extensibility: Add Category / Flavor / Update Flavor selling price & capacity
  router.post('/catalog/categories', (req, res) => {
    const { name } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Nome da categoria inválido.' });
    }
    const clean = name.trim();
    const id = `cat_${clean.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${randomBytes(2).toString('hex')}`;
    const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM categories').get() as { m: number }).m;
    db.prepare('INSERT INTO categories (id, name, sort_order, active) VALUES (?, ?, ?, 1)').run(
      id,
      clean,
      maxOrder + 1
    );
    res.status(201).json({ id, snapshot: readSnapshot(db) });
  });

  router.post('/catalog/flavors', (req, res) => {
    const { categoryId, name, dailyCapacity, sellingPrice } = req.body ?? {};
    if (typeof categoryId !== 'string' || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Categoria e nome do sabor são obrigatórios.' });
    }
    const cap = Math.max(1, Math.round(Number(dailyCapacity) || 12));
    const price =
      sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== ''
        ? Number(Number(sellingPrice).toFixed(2))
        : (DEFAULT_CATEGORY_PRICES[categoryId] ?? null);
    const id = `fl_${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${randomBytes(2).toString('hex')}`;

    db.prepare(
      'INSERT INTO flavors (id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, 1)'
    ).run(id, categoryId, name.trim(), price, cap);
    res.status(201).json({ id, snapshot: readSnapshot(db) });
  });

  router.patch('/catalog/flavors/:id', (req, res) => {
    const { id } = req.params;
    const { sellingPrice, dailyCapacity, active } = req.body ?? {};
    const existing = db.prepare('SELECT * FROM flavors WHERE id = ?').get(id) as
      | { id: string; selling_price: number | null; daily_capacity: number; active: number }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Sabor não encontrado.' });
    }

    const nextPrice =
      sellingPrice === null || sellingPrice === ''
        ? null
        : sellingPrice !== undefined
          ? Number(Number(sellingPrice).toFixed(2))
          : existing.selling_price;
    const nextCap =
      dailyCapacity !== undefined ? Math.max(1, Math.round(Number(dailyCapacity))) : existing.daily_capacity;
    const nextActive = active !== undefined ? (active ? 1 : 0) : existing.active;

    db.prepare('UPDATE flavors SET selling_price = ?, daily_capacity = ?, active = ? WHERE id = ?').run(
      nextPrice,
      nextCap,
      nextActive,
      id
    );
    res.json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Multi-store extensibility
  router.post('/stores', (req, res) => {
    const { name, city } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Nome da loja inválido.' });
    }
    const clean = name.trim();
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + randomBytes(2).toString('hex');
    db.prepare('INSERT INTO stores (id, name, city, is_primary, active) VALUES (?, ?, ?, 0, 1)').run(
      id,
      clean,
      typeof city === 'string' && city.trim() ? city.trim() : 'Lisboa'
    );
    res.status(201).json({ id, snapshot: readSnapshot(db) });
  });

  // Demo Data controls
  router.post('/demo/reset', (_req, res) => {
    seedDemoData(db, true);
    res.json({ ok: true, snapshot: readSnapshot(db) });
  });

  router.post('/demo/clear', (_req, res) => {
    clearDemoData(db);
    res.json({ ok: true, snapshot: readSnapshot(db) });
  });

  // Backup & Restore JSON Snapshot
  router.get('/backup', (_req, res) => {
    const snapshot = readSnapshot(db);
    res.json({
      exportedAt: nowIso(),
      app: 'gestor-estoque-sumos-bairro-azul',
      version: 1,
      data: snapshot,
    });
  });

  router.post('/restore', (req, res) => {
    const payload = req.body?.data ?? req.body;
    if (
      !payload ||
      !Array.isArray(payload.stores) ||
      !Array.isArray(payload.categories) ||
      !Array.isArray(payload.flavors) ||
      !Array.isArray(payload.lots)
    ) {
      return res.status(400).json({ error: 'Ficheiro de cópia de segurança inválido.' });
    }

    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM operations_log').run();
      db.prepare('DELETE FROM daily_sales_logs').run();
      db.prepare('DELETE FROM loans').run();
      db.prepare('DELETE FROM lots').run();
      db.prepare('DELETE FROM flavors').run();
      db.prepare('DELETE FROM categories').run();
      db.prepare('DELETE FROM stores').run();

      const insStore = db.prepare('INSERT INTO stores (id, name, city, is_primary, active) VALUES (?, ?, ?, ?, ?)');
      for (const s of payload.stores) {
        insStore.run(s.id, s.name, s.city || 'Lisboa', s.isPrimary ? 1 : 0, s.active === false ? 0 : 1);
      }

      const insCat = db.prepare('INSERT INTO categories (id, name, sort_order, active) VALUES (?, ?, ?, ?)');
      for (const c of payload.categories) {
        insCat.run(c.id, c.name, Number(c.sortOrder || 0), c.active === false ? 0 : 1);
      }

      const insFl = db.prepare('INSERT INTO flavors (id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, ?)');
      for (const f of payload.flavors) {
        insFl.run(f.id, f.categoryId, f.name, f.sellingPrice ?? null, Number(f.dailyCapacity || 15), f.active === false ? 0 : 1);
      }

      const insLot = db.prepare(`
        INSERT INTO lots (id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date, origin_type, origin_store_id, total_cost, unit_cost, notes, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of payload.lots) {
        insLot.run(
          l.id, l.storeId || 'bairro-azul', l.flavorId, l.qtyInitial, l.qtyRemaining,
          l.entryDate, l.expiryDate, l.originType || 'purchase', l.originStoreId ?? null,
          l.totalCost ?? null, l.unitCost ?? null, l.notes || '', l.isDemo ? 1 : 0, l.createdAt || nowIso()
        );
      }

      const insLoan = db.prepare(`
        INSERT INTO loans (id, direction, partner_store_id, flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status, notes, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const ln of payload.loans || []) {
        insLoan.run(
          ln.id, ln.direction, ln.partnerStoreId, ln.flavorId, ln.lotId ?? null, ln.expiryDate,
          ln.qtyTotal, ln.qtyReturned || 0, ln.loanDate, ln.status || 'open', ln.notes || '', ln.isDemo ? 1 : 0, ln.createdAt || nowIso()
        );
      }

      const insSale = db.prepare(`
        INSERT INTO daily_sales_logs (id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift, target_at_close, notes, is_demo, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const sl of payload.salesLogs || []) {
        insSale.run(
          sl.id, sl.saleDate, sl.flavorId, sl.qtySold, sl.qtyDayShift || 0, sl.qtyNightShift || 0,
          sl.targetAtClose ?? null, sl.notes || '', sl.isDemo ? 1 : 0, sl.updatedAt || nowIso()
        );
      }

      const insOp = db.prepare(`
        INSERT INTO operations_log (id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const op of payload.operations || []) {
        insOp.run(
          op.id, op.timestamp, op.type, op.flavorId, op.lotId ?? null, op.qtyDelta,
          op.originOrDest || '', op.relatedOpId ?? null, op.notes || '', op.isDemo ? 1 : 0
        );
      }

      if (payload.settings) {
        setSetting(db, 'config', {
          primaryStoreId: payload.settings.primaryStoreId || 'bairro-azul',
          shiftSplitDayPct: payload.settings.shiftSplitDayPct ?? 60,
          shiftSplitNightPct: payload.settings.shiftSplitNightPct ?? 40,
          alertThresholds: payload.settings.alertThresholds || { criticalDays: 1, warningDays: 3, attentionDays: 7 },
        });
      }

      ensureBaseCatalog(db);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.json({ ok: true, snapshot: readSnapshot(db) });
  });

  return router;
}
