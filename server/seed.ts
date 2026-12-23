import type { DatabaseSync } from 'node:sqlite';
import { addDaysIso, todayIsoDate } from '../src/domain/fefo';
import { getSetting, setSetting } from './db';

export const DEFAULT_CATEGORY_PRICES: Record<string, number> = {
  cat_cold_pressed: 5.25,
  cat_kombucha: 4.45,
  cat_shots: 3.95,
};

export function ensureBaseCatalog(db: DatabaseSync): void {
  const storeCount = (db.prepare('SELECT COUNT(*) as c FROM stores').get() as { c: number }).c;
  if (storeCount === 0) {
    const insertStore = db.prepare(
      'INSERT INTO stores (id, name, city, is_primary, active) VALUES (?, ?, ?, ?, 1)'
    );
    insertStore.run('bairro-azul', 'Honest Greens Bairro Azul', 'Lisboa', 1);
    insertStore.run('chiado', 'Honest Greens Chiado', 'Lisboa', 0);
    insertStore.run('parque-nacoes', 'Honest Greens Parque das Nações', 'Lisboa', 0);
    insertStore.run('amoreiras', 'Honest Greens Amoreiras', 'Lisboa', 0);
    insertStore.run('saldanha', 'Honest Greens Saldanha', 'Lisboa', 0);
  }

  const catCount = (db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }).c;
  if (catCount === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (id, name, sort_order, active) VALUES (?, ?, ?, 1)'
    );
    insertCat.run('cat_cold_pressed', 'Cold Pressed', 1);
    insertCat.run('cat_kombucha', 'Kombucha', 2);
    insertCat.run('cat_shots', 'Shots', 3);
  }

  const flCount = (db.prepare('SELECT COUNT(*) as c FROM flavors').get() as { c: number }).c;
  if (flCount === 0) {
    const insertFlavor = db.prepare(
      'INSERT INTO flavors (id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, 1)'
    );
    // Cold Pressed (€5.25)
    insertFlavor.run('fl_cp_power', 'cat_cold_pressed', 'Power', DEFAULT_CATEGORY_PRICES.cat_cold_pressed, 18);
    insertFlavor.run('fl_cp_happiness', 'cat_cold_pressed', 'Happiness', DEFAULT_CATEGORY_PRICES.cat_cold_pressed, 16);
    insertFlavor.run('fl_cp_detox', 'cat_cold_pressed', 'Detox', DEFAULT_CATEGORY_PRICES.cat_cold_pressed, 16);
    insertFlavor.run('fl_cp_glow', 'cat_cold_pressed', 'Glow', DEFAULT_CATEGORY_PRICES.cat_cold_pressed, 14);
    // Kombucha (€4.45)
    insertFlavor.run('fl_kb_ginger_lemon', 'cat_kombucha', 'Ginger-Lemon', DEFAULT_CATEGORY_PRICES.cat_kombucha, 14);
    insertFlavor.run('fl_kb_red_berries', 'cat_kombucha', 'Red Berries', DEFAULT_CATEGORY_PRICES.cat_kombucha, 12);
    insertFlavor.run('fl_kb_kiwi_cucumber', 'cat_kombucha', 'Kiwi-Cucumber', DEFAULT_CATEGORY_PRICES.cat_kombucha, 12);
    // Shots (€3.95)
    insertFlavor.run('fl_sh_ginger', 'cat_shots', 'Ginger', DEFAULT_CATEGORY_PRICES.cat_shots, 22);
    insertFlavor.run('fl_sh_spirulina', 'cat_shots', 'Spirulina', DEFAULT_CATEGORY_PRICES.cat_shots, 18);
  } else {
    // Backfill fixed selling prices on existing databases where selling_price is still NULL
    const updateNullPrice = db.prepare(
      'UPDATE flavors SET selling_price = ? WHERE category_id = ? AND selling_price IS NULL'
    );
    for (const [catId, defaultPrice] of Object.entries(DEFAULT_CATEGORY_PRICES)) {
      updateNullPrice.run(defaultPrice, catId);
    }
  }

  const existingConfig = getSetting<Record<string, unknown> | null>(db, 'config', null);
  if (!existingConfig) {
    setSetting(db, 'config', {
      primaryStoreId: 'bairro-azul',
      shiftSplitDayPct: 60,
      shiftSplitNightPct: 40,
      alertThresholds: {
        criticalDays: 1,
        warningDays: 3,
        attentionDays: 7,
      },
    });
  }
}

export function seedDemoData(db: DatabaseSync, forceReset: boolean = false): void {
  ensureBaseCatalog(db);

  const initialized = getSetting<boolean>(db, 'demo_initialized', false);
  const lotsCount = (db.prepare('SELECT COUNT(*) as c FROM lots').get() as { c: number }).c;

  if (!forceReset && (initialized || lotsCount > 0)) {
    return;
  }

  const today = todayIsoDate();
  const d = (offset: number) => addDaysIso(today, offset);

  db.exec('BEGIN');
  try {
    if (forceReset) {
      db.prepare('DELETE FROM operations_log').run();
      db.prepare('DELETE FROM daily_sales_logs').run();
      db.prepare('DELETE FROM loans').run();
      db.prepare('DELETE FROM lots').run();
    }

    const insertLot = db.prepare(`
      INSERT INTO lots (
        id, store_id, flavor_id, qty_initial, qty_remaining,
        entry_date, expiry_date, origin_type, origin_store_id,
        total_cost, unit_cost, notes, is_demo, created_at
      ) VALUES (?, 'bairro-azul', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertOp = db.prepare(`
      INSERT INTO operations_log (
        id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest, related_op_id, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const insertLoan = db.prepare(`
      INSERT INTO loans (
        id, direction, partner_store_id, flavor_id, lot_id, expiry_date,
        qty_total, qty_returned, loan_date, status, notes, is_demo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertSale = db.prepare(`
      INSERT INTO daily_sales_logs (
        id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
        target_at_close, notes, is_demo, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    // 1. Lots across Cold Pressed, Kombucha, and Shots with staggered expiries
    const demoLots = [
      // Expired lot (for waste visibility & Red alert)
      ['LOT-DEMO-01', 'fl_cp_glow', 10, 4, d(-6), d(-1), 'purchase', null, 21.0, 2.1, 'Lote demonstração vencido ontem'],
      // Critical / Expiring soon (1-3 days)
      ['LOT-DEMO-02', 'fl_cp_power', 24, 16, d(-4), d(1), 'purchase', null, 48.0, 2.0, 'Lote demonstração prioridade FEFO (amanhã)'],
      ['LOT-DEMO-03', 'fl_cp_happiness', 36, 30, d(-3), d(2), 'purchase', null, 72.0, 2.0, 'Lote demonstração volume alto — avaliar transferência'],
      ['LOT-DEMO-04', 'fl_sh_ginger', 30, 14, d(-4), d(2), 'purchase', null, 33.0, 1.1, 'Lote demonstração Shots Ginger'],
      ['LOT-DEMO-05', 'fl_kb_red_berries', 18, 9, d(-3), d(3), 'loan_in', 'chiado', null, null, 'Empréstimo recebido de Chiado (demo)'],
      // Attention (4-7 days)
      ['LOT-DEMO-06', 'fl_cp_detox', 24, 20, d(-2), d(5), 'purchase', null, 48.0, 2.0, 'Lote demonstração Detox'],
      ['LOT-DEMO-07', 'fl_kb_ginger_lemon', 24, 18, d(-2), d(6), 'purchase', null, 45.6, 1.9, 'Lote demonstração Kombucha'],
      // Safe (>7 days)
      ['LOT-DEMO-08', 'fl_cp_power', 30, 30, d(-1), d(9), 'purchase', null, 60.0, 2.0, 'Lote demonstração reposição recente'],
      ['LOT-DEMO-09', 'fl_cp_glow', 20, 18, d(-1), d(8), 'purchase', null, 42.0, 2.1, 'Lote demonstração Glow novo'],
      ['LOT-DEMO-10', 'fl_kb_kiwi_cucumber', 20, 16, d(-1), d(11), 'purchase', null, 38.0, 1.9, 'Lote demonstração Kiwi-Cucumber'],
      ['LOT-DEMO-11', 'fl_sh_spirulina', 24, 20, d(0), d(10), 'purchase', null, 28.8, 1.2, 'Lote demonstração recebido hoje'],
    ] as const;

    for (const row of demoLots) {
      insertLot.run(
        row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[9], row[10], `${row[4]}T08:30:00Z`
      );
      insertOp.run(
        `OP-IN-${row[0]}`,
        `${row[4]}T08:30:00Z`,
        row[6] === 'loan_in' ? 'loan_in' : 'purchase',
        row[1],
        row[0],
        row[2],
        row[6] === 'loan_in' ? 'Honest Greens Chiado' : 'Compra Fornecedor (Demo)',
        null,
        row[10]
      );
    }

    // 2. Inter-store Loans (Owed by us + Owed to us + Partial return)
    insertLoan.run(
      'LN-DEMO-01', 'owed_by_us', 'chiado', 'fl_kb_red_berries', 'LOT-DEMO-05', d(3),
      18, 6, d(-3), 'partial', 'Recebido para cobrir rotura fim de semana; 6 un. já devolvidas (demo)', `${d(-3)}T11:00:00Z`
    );
    insertOp.run(
      'OP-RET-DEMO-01', `${d(-1)}T16:10:00Z`, 'return_out', 'fl_kb_red_berries', 'LOT-DEMO-05', -6,
      'Honest Greens Chiado', 'LN-DEMO-01', 'Devolução parcial 6 un. para Chiado (demo)'
    );

    insertLoan.run(
      'LN-DEMO-02', 'owed_to_us', 'parque-nacoes', 'fl_cp_detox', 'LOT-DEMO-06', d(5),
      12, 4, d(-2), 'partial', 'Transferido para evitar excesso em Bairro Azul (demo)', `${d(-2)}T14:20:00Z`
    );
    insertOp.run(
      'OP-OUT-DEMO-02', `${d(-2)}T14:20:00Z`, 'loan_out', 'fl_cp_detox', 'LOT-DEMO-06', -12,
      'Honest Greens Parque das Nações', 'LN-DEMO-02', 'Empréstimo enviado 12 un. (demo)'
    );
    insertOp.run(
      'OP-RET-DEMO-02', `${d(-1)}T10:15:00Z`, 'return_in', 'fl_cp_detox', 'LOT-DEMO-06', 4,
      'Honest Greens Parque das Nações', 'LN-DEMO-02', 'Devolução parcial recebida 4 un. (demo)'
    );

    insertLoan.run(
      'LN-DEMO-03', 'owed_to_us', 'amoreiras', 'fl_sh_ginger', 'LOT-DEMO-04', d(2),
      10, 0, d(-1), 'open', 'Empréstimo enviado a Amoreiras (demo)', `${d(-1)}T15:40:00Z`
    );
    insertOp.run(
      'OP-OUT-DEMO-03', `${d(-1)}T15:40:00Z`, 'loan_out', 'fl_sh_ginger', 'LOT-DEMO-04', -10,
      'Honest Greens Amoreiras', 'LN-DEMO-03', 'Empréstimo enviado 10 un. (demo)'
    );

    // 3. Daily Sales Logs across past 12 days (demonstrating green, orange, red, and 1 gray gap day)
    const dailyHistory: Array<{ offset: number; sales: Array<[string, number, number]> }> = [
      { offset: -12, sales: [['fl_cp_power', 14, 12], ['fl_cp_happiness', 10, 10], ['fl_sh_ginger', 16, 15]] },
      { offset: -11, sales: [['fl_cp_power', 11, 13], ['fl_kb_ginger_lemon', 9, 10], ['fl_sh_spirulina', 10, 12]] },
      { offset: -10, sales: [['fl_cp_detox', 12, 12], ['fl_cp_glow', 8, 9], ['fl_kb_red_berries', 8, 8]] },
      { offset: -9,  sales: [['fl_cp_power', 7, 14], ['fl_cp_happiness', 5, 12]] }, // red day
      // -8 intentionally empty (gray day)
      { offset: -7,  sales: [['fl_cp_power', 15, 14], ['fl_sh_ginger', 18, 16], ['fl_kb_kiwi_cucumber', 9, 9]] },
      { offset: -6,  sales: [['fl_cp_detox', 10, 12], ['fl_cp_glow', 9, 10], ['fl_kb_ginger_lemon', 10, 10]] },
      { offset: -5,  sales: [['fl_cp_happiness', 13, 12], ['fl_sh_ginger', 14, 14]] },
      { offset: -4,  sales: [['fl_cp_power', 8, 15], ['fl_cp_glow', 4, 10]] }, // red day
      { offset: -3,  sales: [['fl_cp_power', 13, 13], ['fl_kb_red_berries', 7, 9], ['fl_sh_spirulina', 11, 10]] },
      { offset: -2,  sales: [['fl_cp_detox', 11, 12], ['fl_cp_happiness', 11, 12], ['fl_sh_ginger', 15, 15]] },
      { offset: -1,  sales: [['fl_cp_power', 12, 14], ['fl_cp_happiness', 6, 15], ['fl_kb_ginger_lemon', 8, 8]] },
    ];

    let opCounter = 1;
    for (const day of dailyHistory) {
      const dateStr = d(day.offset);
      for (const [flavorId, sold, target] of day.sales) {
        const dayShift = Math.round(sold * 0.62);
        const nightShift = sold - dayShift;
        insertSale.run(
          `SAL-DEMO-${opCounter}`, dateStr, flavorId, sold, dayShift, nightShift, target,
          'Registo diário demonstração', `${dateStr}T22:15:00Z`
        );
        insertOp.run(
          `OP-SALE-DEMO-${opCounter}`, `${dateStr}T22:15:00Z`, 'sale', flavorId, null, -sold,
          'Venda Loja Bairro Azul', null, `Venda diária ${dateStr} (${dayShift} diurno / ${nightShift} noturno) [Demo]`
        );
        opCounter++;
      }
    }

    setSetting(db, 'demo_initialized', true);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function clearDemoData(db: DatabaseSync): void {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM operations_log WHERE is_demo = 1').run();
    db.prepare('DELETE FROM daily_sales_logs WHERE is_demo = 1').run();
    db.prepare('DELETE FROM loans WHERE is_demo = 1').run();
    db.prepare('DELETE FROM lots WHERE is_demo = 1').run();
    setSetting(db, 'demo_initialized', true);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
