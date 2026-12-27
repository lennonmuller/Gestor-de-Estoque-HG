import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { addDaysIso, todayIsoDate } from '../src/domain/fefo';
import { DEFAULT_ROLE_PERMISSIONS } from './auth';
import { getTenantSetting, setTenantSetting } from './db';
import { runExpiryWriteOffForTenant } from './expiry';

export const DEFAULT_CATEGORY_PRICES: Record<string, number> = {
  'Cold Pressed': 5.25,
  Kombucha: 4.45,
  Shots: 3.95,
};

function shortId(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}`;
}

export function ensureBaseCatalogForTenant(db: DatabaseSync, tenantId: string): void {
  const existingCats = (
    db.prepare('SELECT COUNT(*) as c FROM categories WHERE tenant_id = ?').get(tenantId) as {
      c: number;
    }
  ).c;

  if (existingCats === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (id, tenant_id, name, sort_order, active) VALUES (?, ?, ?, ?, 1)'
    );
    const catColdId = shortId(`cat_${tenantId.slice(0, 6)}_cp`);
    const catKombId = shortId(`cat_${tenantId.slice(0, 6)}_kb`);
    const catShotId = shortId(`cat_${tenantId.slice(0, 6)}_sh`);

    insertCat.run(catColdId, tenantId, 'Cold Pressed', 1);
    insertCat.run(catKombId, tenantId, 'Kombucha', 2);
    insertCat.run(catShotId, tenantId, 'Shots', 3);

    const insertFlavor = db.prepare(
      'INSERT INTO flavors (id, tenant_id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, ?, 1)'
    );
    // Cold Pressed
    insertFlavor.run(shortId('fl'), tenantId, catColdId, 'Power', 5.25, 18);
    insertFlavor.run(shortId('fl'), tenantId, catColdId, 'Happiness', 5.25, 16);
    insertFlavor.run(shortId('fl'), tenantId, catColdId, 'Detox', 5.25, 16);
    insertFlavor.run(shortId('fl'), tenantId, catColdId, 'Glow', 5.25, 14);
    // Kombucha
    insertFlavor.run(shortId('fl'), tenantId, catKombId, 'Ginger-Lemon', 4.45, 14);
    insertFlavor.run(shortId('fl'), tenantId, catKombId, 'Red Berries', 4.45, 12);
    insertFlavor.run(shortId('fl'), tenantId, catKombId, 'Kiwi-Cucumber', 4.45, 12);
    // Shots
    insertFlavor.run(shortId('fl'), tenantId, catShotId, 'Ginger', 3.95, 22);
    insertFlavor.run(shortId('fl'), tenantId, catShotId, 'Spirulina', 3.95, 18);
  }

  const existingConfig = getTenantSetting<Record<string, unknown> | null>(
    db,
    tenantId,
    'config',
    null
  );
  if (!existingConfig) {
    setTenantSetting(db, tenantId, 'config', {
      primaryStoreId: tenantId,
      shiftSplitDayPct: 60,
      shiftSplitNightPct: 40,
      shiftHoursLabel: 'Diurno 08:00–16:00 · Noturno 16:00–23:00',
      alertThresholds: {
        criticalDays: 1,
        warningDays: 3,
        attentionDays: 7,
      },
    });
  }

  const existingPerms = getTenantSetting<Record<string, unknown> | null>(
    db,
    tenantId,
    'role_permissions',
    null
  );
  if (!existingPerms) {
    setTenantSetting(db, tenantId, 'role_permissions', DEFAULT_ROLE_PERMISSIONS);
  }
}

export function seedDemoDataForTenant(
  db: DatabaseSync,
  tenantId: string,
  forceReset: boolean = false
): void {
  ensureBaseCatalogForTenant(db, tenantId);

  const storeRow = db
    .prepare('SELECT id, name FROM stores WHERE id = ?')
    .get(tenantId) as { id: string; name: string } | undefined;
  if (!storeRow) {
    throw new Error('Unidade não encontrada para dados de demonstração.');
  }

  const lotsCount = (
    db.prepare('SELECT COUNT(*) as c FROM lots WHERE store_id = ?').get(tenantId) as { c: number }
  ).c;
  if (!forceReset && lotsCount > 0) {
    return;
  }

  // Pick a partner store (any other store in the DB, or self fallback omitted)
  const partnerRow = db
    .prepare('SELECT id, name FROM stores WHERE id != ? AND active = 1 ORDER BY name ASC LIMIT 1')
    .get(tenantId) as { id: string; name: string } | undefined;
  const partnerId = partnerRow ? partnerRow.id : tenantId;
  const partnerName = partnerRow ? partnerRow.name : 'Unidade Parceira (Demo)';

  const flavors = db
    .prepare('SELECT id, name FROM flavors WHERE tenant_id = ? AND active = 1')
    .all(tenantId) as Array<{ id: string; name: string }>;
  const findFlavor = (name: string) => flavors.find((f) => f.name === name)?.id || flavors[0]?.id;

  const fPower = findFlavor('Power');
  const fHappiness = findFlavor('Happiness');
  const fDetox = findFlavor('Detox');
  const fGlow = findFlavor('Glow');
  const fGingerLemon = findFlavor('Ginger-Lemon');
  const fRedBerries = findFlavor('Red Berries');
  const fKiwi = findFlavor('Kiwi-Cucumber');
  const fGingerShot = findFlavor('Ginger');
  const fSpirulina = findFlavor('Spirulina');

  if (!fPower || !fHappiness || !fDetox || !fGlow) {
    throw new Error('Catálogo base insuficiente para gerar demonstração.');
  }

  const today = todayIsoDate();
  const d = (offset: number) => addDaysIso(today, offset);
  const tag = tenantId.slice(0, 6).toUpperCase();

  db.exec('BEGIN');
  try {
    if (forceReset) {
      db.prepare('DELETE FROM inventory_losses WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
      db.prepare('DELETE FROM operations_log WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
      db.prepare('DELETE FROM daily_sales_logs WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
      db.prepare('DELETE FROM loans WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
      db.prepare('DELETE FROM lots WHERE store_id = ? AND is_demo = 1').run(tenantId);
    }

    const insertLot = db.prepare(`
      INSERT INTO lots (
        id, store_id, flavor_id, qty_initial, qty_remaining,
        entry_date, expiry_date, origin_type, origin_store_id, origin_transfer_id,
        total_cost, unit_cost, notes, created_by_user_id, is_demo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, 1, ?)
    `);

    const insertOp = db.prepare(`
      INSERT INTO operations_log (
        id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta,
        origin_or_dest, related_op_id, actor_user_id, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1)
    `);

    const insertLoan = db.prepare(`
      INSERT INTO loans (
        id, tenant_id, direction, partner_store_id, partner_tenant_id, transfer_id,
        flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status,
        notes, created_by_user_id, is_demo, created_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)
    `);

    const insertSale = db.prepare(`
      INSERT INTO daily_sales_logs (
        id, tenant_id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
        target_at_close, notes, updated_by_user_id, is_demo, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)
      ON CONFLICT(tenant_id, sale_date, flavor_id) DO NOTHING
    `);

    const demoLots: Array<[string, string, number, number, string, string, string, string | null, number | null, number | null, string]> = [
      [`LOT-D-${tag}-01`, fGlow, 10, 4, d(-6), d(-1), 'purchase', null, 21.0, 2.1, 'Lote demonstração vencido ontem'],
      [`LOT-D-${tag}-02`, fPower, 24, 16, d(-4), d(1), 'purchase', null, 48.0, 2.0, 'Lote demonstração prioridade FEFO (amanhã)'],
      [`LOT-D-${tag}-03`, fHappiness, 36, 30, d(-3), d(2), 'purchase', null, 72.0, 2.0, 'Lote demonstração volume alto — avaliar transferência'],
      [`LOT-D-${tag}-04`, fGingerShot, 30, 14, d(-4), d(2), 'purchase', null, 33.0, 1.1, 'Lote demonstração Shots Ginger'],
      [`LOT-D-${tag}-05`, fRedBerries, 18, 9, d(-3), d(3), 'loan_in', partnerId, null, null, `Empréstimo recebido de ${partnerName} (demo)`],
      [`LOT-D-${tag}-06`, fDetox, 24, 20, d(-2), d(5), 'purchase', null, 48.0, 2.0, 'Lote demonstração Detox'],
      [`LOT-D-${tag}-07`, fGingerLemon, 24, 18, d(-2), d(6), 'purchase', null, 45.6, 1.9, 'Lote demonstração Kombucha'],
      [`LOT-D-${tag}-08`, fPower, 30, 30, d(-1), d(9), 'purchase', null, 60.0, 2.0, 'Lote demonstração reposição recente'],
      [`LOT-D-${tag}-09`, fGlow, 20, 18, d(-1), d(8), 'purchase', null, 42.0, 2.1, 'Lote demonstração Glow novo'],
      [`LOT-D-${tag}-10`, fKiwi, 20, 16, d(-1), d(11), 'purchase', null, 38.0, 1.9, 'Lote demonstração Kiwi-Cucumber'],
      [`LOT-D-${tag}-11`, fSpirulina, 24, 20, d(0), d(10), 'purchase', null, 28.8, 1.2, 'Lote demonstração recebido hoje'],
    ];

    for (const row of demoLots) {
      insertLot.run(
        row[0], tenantId, row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[9], row[10], `${row[4]}T08:30:00Z`
      );
      insertOp.run(
        `OP-IN-${row[0]}`, tenantId, `${row[4]}T08:30:00Z`,
        row[6] === 'loan_in' ? 'loan_in' : 'purchase',
        row[1], row[0], row[2],
        row[6] === 'loan_in' ? partnerName : 'Compra Fornecedor (Demo)',
        null, row[10]
      );
    }

    if (partnerRow) {
      const ln1 = `LN-D-${tag}-01`;
      insertLoan.run(
        ln1, tenantId, 'owed_by_us', partnerId, fRedBerries, `LOT-D-${tag}-05`, d(3),
        18, 6, d(-3), 'partial', 'Recebido para cobrir rotura; 6 un. devolvidas (demo)', `${d(-3)}T11:00:00Z`
      );
      insertOp.run(
        `OP-RET-${ln1}`, tenantId, `${d(-1)}T16:10:00Z`, 'return_out', fRedBerries, `LOT-D-${tag}-05`, -6,
        partnerName, ln1, `Devolução parcial 6 un. para ${partnerName} (demo)`
      );
    }

    const dailyHistory: Array<{ offset: number; sales: Array<[string, number, number]> }> = [
      { offset: -10, sales: [[fPower, 14, 12], [fHappiness, 10, 10], [fGingerShot, 16, 15]] },
      { offset: -9, sales: [[fPower, 11, 13], [fGingerLemon, 9, 10], [fSpirulina, 10, 12]] },
      { offset: -8, sales: [[fDetox, 12, 12], [fGlow, 8, 9], [fRedBerries, 8, 8]] },
      { offset: -6, sales: [[fPower, 15, 14], [fGingerShot, 18, 16], [fKiwi, 9, 9]] },
      { offset: -5, sales: [[fDetox, 10, 12], [fGlow, 9, 10], [fGingerLemon, 10, 10]] },
      { offset: -4, sales: [[fHappiness, 13, 12], [fGingerShot, 14, 14]] },
      { offset: -3, sales: [[fPower, 8, 15], [fGlow, 4, 10]] },
      { offset: -2, sales: [[fPower, 13, 13], [fRedBerries, 7, 9], [fSpirulina, 11, 10]] },
      { offset: -1, sales: [[fDetox, 11, 12], [fHappiness, 11, 12], [fGingerShot, 15, 15]] },
    ];

    let opCounter = 1;
    for (const day of dailyHistory) {
      const dateStr = d(day.offset);
      for (const [flavorId, sold, target] of day.sales) {
        const dayShift = Math.round(sold * 0.62);
        const nightShift = sold - dayShift;
        insertSale.run(
          `SAL-D-${tag}-${opCounter}`, tenantId, dateStr, flavorId, sold, dayShift, nightShift, target,
          'Registo diário demonstração', `${dateStr}T22:15:00Z`
        );
        insertOp.run(
          `OP-SD-${tag}-${opCounter}`, tenantId, `${dateStr}T22:15:00Z`, 'sale', flavorId, null, -sold,
          `Venda ${storeRow.name}`, null, `Venda diária ${dateStr} (${dayShift} diurno / ${nightShift} noturno) [Demo]`
        );
        opCounter++;
      }
    }

    setTenantSetting(db, tenantId, 'demo_initialized', true);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Trigger automated expiry write-off so demo immediately shows realistic expired loss & report
  runExpiryWriteOffForTenant(db, tenantId, { trigger: 'demo_seed' });
}

export function clearDemoDataForTenant(db: DatabaseSync, tenantId: string): void {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM inventory_losses WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
    db.prepare('DELETE FROM operations_log WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
    db.prepare('DELETE FROM daily_sales_logs WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
    db.prepare('DELETE FROM loans WHERE tenant_id = ? AND is_demo = 1').run(tenantId);
    db.prepare('DELETE FROM lots WHERE store_id = ? AND is_demo = 1').run(tenantId);
    setTenantSetting(db, tenantId, 'demo_initialized', true);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
