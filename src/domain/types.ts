export type NavSectionId =
  | 'dashboard'
  | 'targets'
  | 'entries'
  | 'outputs'
  | 'loans'
  | 'reports'
  | 'history'
  | 'users'
  | 'settings'
  | 'platform';

export type StoreRole = 'admin' | 'manager' | 'operator' | 'readonly';
export type MembershipStatus = 'active' | 'suspended' | 'revoked';
export type UserStatus = 'active' | 'suspended';
export type TenantStatus = 'active' | 'inactive';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export type TransferStatus =
  | 'pending'
  | 'awaiting_confirmation'
  | 'in_transit'
  | 'received'
  | 'partially_received'
  | 'rejected'
  | 'cancelled';

export type LotOriginType = 'purchase' | 'loan_in' | 'return_in' | 'transfer_in';

export type LotStatus = 'active' | 'depleted' | 'expired_closed';

export type LossReason =
  | 'expiry'
  | 'damage'
  | 'operational'
  | 'stock_adjustment'
  | 'other';

export type LossSource = 'auto_expiry' | 'manual';
export type LossStatus = 'active' | 'reversed';

export type OperationType =
  | 'purchase'
  | 'loan_in'
  | 'sale'
  | 'loan_out'
  | 'return_in'
  | 'return_out'
  | 'transfer_out'
  | 'transfer_in'
  | 'transfer_reversal'
  | 'expiry_writeoff'
  | 'manual_loss'
  | 'loss_reversal'
  | 'correction';

export type LoanDirection = 'owed_by_us' | 'owed_to_us';
export type LoanStatus = 'open' | 'partial' | 'settled';
export type AlertSeverity = 'red' | 'orange' | 'yellow' | 'green';

export interface RolePermissionsConfig {
  operatorCanAddPurchases: boolean;
  operatorCanAddExternalLoanIn: boolean;
  managerCanCorrectOperations: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin: boolean;
  status: UserStatus;
}

export interface UserMembershipSummary {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  location: string;
  internalCode: string;
  role: StoreRole;
  status: MembershipStatus;
  tenantStatus: TenantStatus;
}

export interface ActiveSessionContext {
  user: AuthUser;
  memberships: UserMembershipSummary[];
  activeTenantId: string | null;
  activeTenant: StoreUnit | null;
  activeRole: StoreRole | null;
  isSupportSession: boolean;
  supportReason: string | null;
  supportExpiresAt: string | null;
  permissions: RolePermissionsConfig;
}

export interface StoreUnit {
  id: string;
  slug: string;
  name: string;
  city: string;
  location: string;
  internalCode: string;
  contactEmail: string;
  contactPhone: string;
  status: TenantStatus;
  timezone: string;
  isDemo: boolean;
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
  originTransferId?: string | null;
  totalCost: number | null;
  unitCost: number | null;
  notes: string;
  status?: LotStatus;
  qtyExpiredWrittenOff?: number;
  expiredAt?: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface InventoryLossRecord {
  id: string;
  tenantId: string;
  lotId: string;
  categoryId: string | null;
  categoryNameSnapshot: string;
  flavorId: string | null;
  flavorNameSnapshot: string;
  qtyLost: number;
  expiryDate: string;
  writeOffDate: string;
  reason: LossReason;
  source: LossSource;
  unitCost: number | null;
  totalEstimatedLoss: number | null;
  notes: string;
  status: LossStatus;
  reversedAt: string | null;
  reversedByUserId: string | null;
  reversalReason: string | null;
  actorUserId: string | null;
  relatedOpId: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface ExpiryCheckRunRecord {
  id: string;
  tenantId: string;
  checkedDate: string;
  status: 'success' | 'failed';
  lotsProcessed: number;
  unitsWrittenOff: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface LoanRecord {
  id: string;
  direction: LoanDirection;
  partnerStoreId: string;
  partnerTenantId?: string | null;
  transferId?: string | null;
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
  actorUserId?: string | null;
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
  storeName: string;
  storeLocation: string;
  storeInternalCode: string;
  storeContactEmail: string;
  storeContactPhone: string;
  timezone: string;
  shiftSplitDayPct: number; // default 60
  shiftSplitNightPct: number; // default 40
  shiftHoursLabel: string;
  alertThresholds: AlertThresholds;
  rolePermissions: RolePermissionsConfig;
  authEnabled: boolean;
}

export interface InterStoreTransfer {
  id: string;
  transferCode: string;
  originTenantId: string;
  originTenantName: string;
  destinationTenantId: string;
  destinationTenantName: string;
  directionForActiveTenant: 'outgoing' | 'incoming';
  originFlavorId: string;
  destinationFlavorId: string | null;
  flavorNameSnapshot: string;
  categoryNameSnapshot: string;
  sourceLotId: string | null;
  destinationLotId: string | null;
  expiryDate: string;
  qtyRequested: number;
  qtySent: number;
  qtyReceived: number;
  qtyReturned: number;
  status: TransferStatus;
  reason: string;
  notes: string;
  createdByUserId: string;
  confirmedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoreNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  relatedEntityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface AppSnapshot {
  activeTenant: StoreUnit;
  stores: StoreUnit[];
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  lots: JuiceLot[];
  loans: LoanRecord[];
  salesLogs: DailySalesLog[];
  operations: OperationRecord[];
  losses: InventoryLossRecord[];
  lastExpiryCheck: ExpiryCheckRunRecord | null;
  transfers: InterStoreTransfer[];
  notifications: StoreNotification[];
  settings: AppSettings;
}

export interface StoreUserRecord {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string;
  role: StoreRole;
  membershipStatus: MembershipStatus;
  userStatus: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StoreInvitationRecord {
  id: string;
  email: string;
  role: StoreRole;
  status: InvitationStatus;
  invitedByUserId: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string | null;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PlatformStoreSummary {
  id: string;
  slug: string;
  name: string;
  city: string;
  location: string;
  internalCode: string;
  contactEmail: string;
  contactPhone: string;
  status: TenantStatus;
  isDemo: boolean;
  activeUsersCount: number;
  pendingInvitesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformUserSummary {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin: boolean;
  status: UserStatus;
  memberships: Array<{
    tenantId: string;
    tenantName: string;
    role: StoreRole;
    status: MembershipStatus;
  }>;
  createdAt: string;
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
  pendingExpiredUnits: number;
  writtenOffUnits: number;
  expiredValue: number | null;
  currentMonthUnits: number;
  previousMonthUnits: number;
  currentMonthValue: number | null;
  momDeltaPct: number | null;
  wastePctOfEntries: number;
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

export interface LossReportMetrics {
  totalLostQty: number;
  expiryLostQty: number;
  estimatedFinancialLoss: number | null;
  hasAnyCostedLoss: boolean;
  affectedLotsCount: number;
  topLostFlavor: { name: string; qty: number } | null;
  topWasteCategory: { name: string; qty: number } | null;
  totalEnteredQty: number;
  wastePctVsEntries: number;
  currentMonthUnits: number;
  previousMonthUnits: number;
  currentMonthValue: number | null;
  momDeltaPct: number | null;
  byMonth: Array<{
    month: string;
    qtyLost: number;
    financialLoss: number | null;
    boughtQty: number;
    soldQty: number;
  }>;
  byCategory: Array<{ name: string; qty: number; value: number | null }>;
  byFlavor: Array<{ name: string; categoryName: string; qty: number; value: number | null }>;
  byReason: Array<{ reason: LossReason; label: string; qty: number; value: number | null }>;
  comparison: {
    boughtQty: number;
    soldQty: number;
    lostQty: number;
  };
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
