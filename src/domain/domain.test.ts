import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateFefo, getAvailableStockForFlavor } from './fefo';
import { computeDailyTargets, computeShiftSplit, evaluateTargetStatus } from './targets';
import { computeAlerts } from './alerts';
import { computeFinancialMetrics, computeWasteMetrics } from './reports';
import type {
  AppSettings,
  DailySalesLog,
  JuiceLot,
  LoanRecord,
  ProductCategory,
  ProductFlavor,
} from './types';

const settings: AppSettings = {
  primaryStoreId: 'unit-alpha',
  storeName: 'Unidade Teste Alpha',
  storeLocation: 'Lisboa',
  storeInternalCode: 'HG-ALP',
  storeContactEmail: '',
  storeContactPhone: '',
  timezone: 'Europe/Lisbon',
  shiftSplitDayPct: 60,
  shiftSplitNightPct: 40,
  shiftHoursLabel: '09:00–22:00',
  alertThresholds: { criticalDays: 1, warningDays: 3, attentionDays: 7 },
  rolePermissions: {
    operatorCanAddPurchases: true,
    operatorCanAddExternalLoanIn: true,
    managerCanCorrectOperations: true,
  },
  authEnabled: true,
};

const categories: ProductCategory[] = [
  { id: 'cat_cp', name: 'Cold Pressed', sortOrder: 1, active: true },
  { id: 'cat_kb', name: 'Kombucha', sortOrder: 2, active: true },
];

const flavors: ProductFlavor[] = [
  {
    id: 'fl_power',
    categoryId: 'cat_cp',
    name: 'Power',
    sellingPrice: 4.5,
    dailyCapacity: 15,
    active: true,
  },
  {
    id: 'fl_ginger_lemon',
    categoryId: 'cat_kb',
    name: 'Ginger-Lemon',
    sellingPrice: null,
    dailyCapacity: 12,
    active: true,
  },
];

test('FEFO allocates earliest expiring non-expired lots first and ignores expired lots', () => {
  const refDate = '2026-12-20';
  const lots: JuiceLot[] = [
    {
      id: 'LOT-EXP',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 10,
      qtyRemaining: 10,
      entryDate: '2026-12-10',
      expiryDate: '2026-12-19', // expired
      originType: 'purchase',
      originStoreId: null,
      totalCost: 20,
      unitCost: 2,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-10T08:00:00Z',
    },
    {
      id: 'LOT-LATER',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 20,
      qtyRemaining: 20,
      entryDate: '2026-12-18',
      expiryDate: '2026-12-25',
      originType: 'purchase',
      originStoreId: null,
      totalCost: 40,
      unitCost: 2,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-18T08:00:00Z',
    },
    {
      id: 'LOT-SOON',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 8,
      qtyRemaining: 8,
      entryDate: '2026-12-17',
      expiryDate: '2026-12-22',
      originType: 'purchase',
      originStoreId: null,
      totalCost: 16,
      unitCost: 2,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-17T08:00:00Z',
    },
  ];

  // Available must exclude LOT-EXP (only 8 + 20 = 28)
  assert.equal(getAvailableStockForFlavor(lots, 'fl_power', refDate), 28);

  // Selling 12 must consume 8 from LOT-SOON and 4 from LOT-LATER
  const res = allocateFefo(lots, 'fl_power', 12, refDate);
  assert.equal(res.valid, true);
  assert.equal(res.allocations.length, 2);
  assert.deepEqual(res.allocations[0], {
    lotId: 'LOT-SOON',
    expiryDate: '2026-12-22',
    deductQty: 8,
    remainingAfter: 0,
  });
  assert.deepEqual(res.allocations[1], {
    lotId: 'LOT-LATER',
    expiryDate: '2026-12-25',
    deductQty: 4,
    remainingAfter: 16,
  });

  // Never allow negative stock
  const invalidRes = allocateFefo(lots, 'fl_power', 29, refDate);
  assert.equal(invalidRes.valid, false);
  assert.equal(invalidRes.allocations.length, 0);
});

test('Smart daily targets divide non-expired stock by days remaining and flag capacity overload', () => {
  const refDate = '2026-12-20';
  // 30 units expiring in 3 days (Dec 20, 21, 22 => 3 operating days) => 10/day
  // Plus 30 more units expiring in 2 days (Dec 20, 21 => 2 days) => 15/day => total 25/day > 15 capacity!
  const lots: JuiceLot[] = [
    {
      id: 'LOT-1',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 30,
      qtyRemaining: 30,
      entryDate: '2026-12-18',
      expiryDate: '2026-12-21', // 2 days inclusive
      originType: 'purchase',
      originStoreId: null,
      totalCost: 60,
      unitCost: 2,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-18T08:00:00Z',
    },
    {
      id: 'LOT-EXP-ONLY',
      storeId: 'unit-alpha',
      flavorId: 'fl_ginger_lemon',
      qtyInitial: 10,
      qtyRemaining: 10,
      entryDate: '2026-12-10',
      expiryDate: '2026-12-19', // already expired
      originType: 'purchase',
      originStoreId: null,
      totalCost: null,
      unitCost: null,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-10T08:00:00Z',
    },
  ];

  const targets = computeDailyTargets({
    categories,
    flavors,
    lots,
    salesLogs: [],
    settings,
    refDate,
  });

  const powerTarget = targets.find((t) => t.flavorId === 'fl_power')!;
  assert.equal(powerTarget.dailyTarget, 15);
  assert.equal(powerTarget.dayShiftTarget, 9);
  assert.equal(powerTarget.nightShiftTarget, 6);

  // Already expired flavor must NOT inflate daily target
  const glTarget = targets.find((t) => t.flavorId === 'fl_ginger_lemon')!;
  assert.equal(glTarget.availableQty, 0);
  assert.equal(glTarget.expiredQty, 10);
  assert.equal(glTarget.dailyTarget, 0);

  // Test transfer recommendation when qty exceeds capacity * days
  lots[0].qtyRemaining = 40; // 40 over 2 days = 20/day > 15 capacity
  const overloaded = computeDailyTargets({
    categories,
    flavors,
    lots,
    salesLogs: [],
    settings,
    refDate,
  });
  const overloadedPower = overloaded.find((t) => t.flavorId === 'fl_power')!;
  assert.equal(overloadedPower.impossibleOnCurrentCapacity, true);
  assert.equal(overloadedPower.transferRecommended, true);
});

test('Shift split respects configurable percentages and target status colors', () => {
  assert.deepEqual(computeShiftSplit(25, 60), { dayShiftTarget: 15, nightShiftTarget: 10 });
  assert.deepEqual(computeShiftSplit(25, 70), { dayShiftTarget: 18, nightShiftTarget: 7 });
  assert.equal(evaluateTargetStatus(20, 20, true), 'green');
  assert.equal(evaluateTargetStatus(20, 15, true), 'orange');
  assert.equal(evaluateTargetStatus(20, 8, true), 'red');
  assert.equal(evaluateTargetStatus(20, 0, false), 'gray');
});

test('Alerts, waste, and optional financials compute accurately without inventing prices', () => {
  const refDate = '2026-12-20';
  const lots: JuiceLot[] = [
    {
      id: 'LOT-E1',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 5,
      qtyRemaining: 5,
      entryDate: '2026-12-10',
      expiryDate: '2026-12-18',
      originType: 'purchase',
      originStoreId: null,
      totalCost: 10,
      unitCost: 2,
      notes: '',
      isDemo: true,
      createdAt: '2026-12-10T08:00:00Z',
    },
  ];
  const salesLogs: DailySalesLog[] = [
    {
      id: 'sal_1',
      saleDate: '2026-12-20',
      flavorId: 'fl_power',
      qtySold: 4,
      qtyDayShift: 3,
      qtyNightShift: 1,
      targetAtClose: 4,
      notes: '',
      isDemo: true,
      updatedAt: '2026-12-20T20:00:00Z',
    },
  ];
  const loans: LoanRecord[] = [
    {
      id: 'ln_1',
      direction: 'owed_to_us',
      partnerStoreId: 'chiado',
      flavorId: 'fl_power',
      lotId: 'LOT-E1',
      expiryDate: '2026-12-24',
      qtyTotal: 10,
      qtyReturned: 4,
      loanDate: '2026-12-19',
      status: 'partial',
      notes: '',
      isDemo: true,
      createdAt: '2026-12-19T12:00:00Z',
    },
  ];

  const targets = computeDailyTargets({
    categories,
    flavors,
    lots,
    salesLogs,
    settings,
    refDate,
  });

  const alerts = computeAlerts({
    categories,
    flavors,
    lots,
    loans,
    targets,
    settings,
    refDate,
  });
  assert.ok(alerts.some((a) => a.severity === 'red' && a.lotId === 'LOT-E1'));
  assert.ok(alerts.some((a) => a.severity === 'yellow' && a.id === 'loans_pending'));

  const waste = computeWasteMetrics({
    categories,
    flavors,
    lots,
    loans,
    targets,
    settings,
    refDate,
  });
  assert.equal(waste.expiredUnits, 5);
  assert.equal(waste.expiredValue, 10);
  assert.equal(waste.transferredBeforeExpiryUnits, 10);

  const fin = computeFinancialMetrics({
    categories,
    flavors,
    lots,
    salesLogs,
    refDate,
  });
  assert.equal(fin.totalPurchaseSpend, 10);
  assert.equal(fin.inventoryRetailValue, 0); // LOT-E1 is expired, so valid stock retail value is 0
  assert.equal(fin.cogsValue, 8); // 4 sold * 2.00 unitCost
  assert.equal(fin.estimatedRevenue, 18); // 4 sold * 4.50 sellingPrice
  assert.equal(fin.estimatedMargin, 10);

  // Manual stock without cost still computes retail stock value from fixed selling price
  const manualLots: JuiceLot[] = [
    {
      id: 'LOT-MAN-1',
      storeId: 'unit-alpha',
      flavorId: 'fl_power',
      qtyInitial: 10,
      qtyRemaining: 10,
      entryDate: '2026-12-20',
      expiryDate: '2026-12-27',
      originType: 'purchase',
      originStoreId: null,
      totalCost: null,
      unitCost: null,
      notes: '',
      isDemo: false,
      createdAt: '2026-12-20T09:00:00Z',
    },
  ];
  const finManual = computeFinancialMetrics({
    categories,
    flavors,
    lots: manualLots,
    salesLogs: [],
    refDate,
  });
  assert.equal(finManual.inventoryRetailValue, 45);
  assert.equal(finManual.estimatedMargin, null);
  assert.equal(finManual.byFlavor[0].stockRetailValue, 45);
});
