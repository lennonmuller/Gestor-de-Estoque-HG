export type NavSectionId =
  | 'dashboard'
  | 'targets'
  | 'entries'
  | 'outputs'
  | 'loans'
  | 'reports'
  | 'history'
  | 'settings';

export type LotOriginType = 'purchase' | 'loan_in' | 'return_in';

export type OperationType =
  | 'purchase'
  | 'loan_in'
  | 'sale'
  | 'loan_out'
  | 'return_in'
  | 'return_out'
  | 'correction';

export type LoanDirection = 'owed_by_us' | 'owed_to_us';
export type LoanStatus = 'open' | 'partial' | 'settled';
export type AlertSeverity = 'red' | 'orange' | 'yellow' | 'green';

export interface StoreUnit {
  id: string;
  name: string;
  city: string;
  isPrimary: boolean;
  active: boolean;
}

export interface ProductCategory {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface ProductFlavor {
  id: string;
  categoryId: string;
  name: string;
  sellingPrice: number | null;
  dailyCapacity: number;
  active: boolean;
}

export interface JuiceLot {
  id: string;
  storeId: string;
  flavorId: string;
  qtyInitial: number;
  qtyRemaining: number;
  entryDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  originType: LotOriginType;
  originStoreId: string | null;
  totalCost: number | null;
  unitCost: number | null;
  notes: string;
  isDemo: boolean;
  createdAt: string;
}

export interface LoanRecord {
  id: string;
  direction: LoanDirection;
  partnerStoreId: string;
  flavorId: string;
  lotId: string | null;
  expiryDate: string;
  qtyTotal: number;
  qtyReturned: number;
  loanDate: string;
  status: LoanStatus;
  notes: string;
  isDemo: boolean;
  createdAt: string;
}

export interface DailySalesLog {
  id: string;
  saleDate: string; // YYYY-MM-DD
  flavorId: string;
  qtySold: number;
  qtyDayShift: number;
  qtyNightShift: number;
  targetAtClose: number | null;
  notes: string;
  isDemo: boolean;
  updatedAt: string;
}

export interface OperationRecord {
  id: string;
  timestamp: string;
  type: OperationType;
  flavorId: string;
  lotId: string | null;
  qtyDelta: number;
  originOrDest: string;
  relatedOpId: string | null;
  notes: string;
  isDemo: boolean;
}

export interface AlertThresholds {
  criticalDays: number; // default 1
  warningDays: number; // default 3
  attentionDays: number; // default 7
}

export interface AppSettings {
  primaryStoreId: string;
  shiftSplitDayPct: number; // default 60
  shiftSplitNightPct: number; // default 40
  alertThresholds: AlertThresholds;
  authEnabled: boolean;
}

export interface AppSnapshot {
  stores: StoreUnit[];
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  salesLogs: DailySalesLog[];
  operations: OperationRecord[];
  settings: AppSettings;
}

export interface FefoAllocationItem {
  lotId: string;
  expiryDate: string;
  deductQty: number;
  remainingAfter: number;
}

export interface FefoValidationResult {
  valid: boolean;
  error?: string;
  availableQty: number;
  allocations: FefoAllocationItem[];
}

export interface ProductTargetDetail {
  flavorId: string;
  flavorName: string;
  categoryId: string;
  categoryName: string;
  availableQty: number;
  expiredQty: number;
  dailyTarget: number;
  dayShiftTarget: number;
  nightShiftTarget: number;
  soldToday: number;
  missedYesterday: number;
  earliestExpiry: string | null;
  daysToEarliestExpiry: number | null;
  dailyCapacity: number;
  impossibleOnCurrentCapacity: boolean;
  transferRecommended: boolean;
  transferReason: string | null;
  lotBreakdown: Array<{
    lotId: string;
    expiryDate: string;
    qtyRemaining: number;
    daysLeft: number;
    dailyNeeded: number;
  }>;
}

export interface CalendarDaySummary {
  date: string;
  targetQty: number;
  soldQty: number;
  dayShiftSold: number;
  nightShiftSold: number;
  dayShiftTarget: number;
  nightShiftTarget: number;
  pct: number;
  status: 'green' | 'orange' | 'red' | 'gray';
  hasRecord: boolean;
  products: Array<{
    flavorId: string;
    flavorName: string;
    categoryName: string;
    soldQty: number;
    targetQty: number;
  }>;
}

export interface AlertItem {
  id: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
  flavorId?: string;
  lotId?: string;
  actionHint?: string;
}

export interface DashboardMetrics {
  totalAvailable: number;
  byCategory: Array<{ categoryId: string; name: string; qty: number }>;
  coldPressedQty: number;
  kombuchaQty: number;
  shotsQty: number;
  expiringSoonQty: number;
  expiredQty: number;
  lentOutPendingQty: number;
  borrowedPendingQty: number;
  atRiskWasteQty: number;
  byFlavor: Array<{ flavorId: string; name: string; categoryName: string; qty: number }>;
  expiryBuckets: Array<{ label: string; severity: AlertSeverity; qty: number }>;
  dailyFlows: Array<{ date: string; inflows: number; outflows: number; sales: number }>;
  turnover: Array<{
    flavorId: string;
    name: string;
    categoryName: string;
    soldPeriod: number;
    availableQty: number;
    turnoverRate: number;
  }>;
}

export interface WasteMetrics {
  expiredUnits: number;
  expiredValue: number | null;
  transferredBeforeExpiryUnits: number;
  atRiskUnits: number;
  expiredLots: Array<{
    lotId: string;
    flavorName: string;
    categoryName: string;
    qtyExpired: number;
    expiryDate: string;
    estimatedLoss: number | null;
  }>;
  byMonth: Array<{ month: string; expiredUnits: number; transferredUnits: number }>;
}

export interface FinancialMetrics {
  totalPurchaseSpend: number;
  inventoryCostValue: number;
  inventoryRetailValue: number | null;
  cogsValue: number;
  estimatedRevenue: number | null;
  estimatedMargin: number | null;
  hasCostData: boolean;
  hasSellingPriceData: boolean;
  byFlavor: Array<{
    flavorId: string;
    flavorName: string;
    categoryName: string;
    availableQty: number;
    avgUnitCost: number | null;
    stockCostValue: number | null;
    stockRetailValue: number | null;
    sellingPrice: number | null;
    soldQty: number;
    cogs: number | null;
    revenue: number | null;
    margin: number | null;
  }>;
}
