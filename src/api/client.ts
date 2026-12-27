import type {
  ActiveSessionContext,
  AppSnapshot,
  AuditLogEntry,
  InventoryLossRecord,
  LossReason,
  PlatformStoreSummary,
  PlatformUserSummary,
  RolePermissionsConfig,
  StoreInvitationRecord,
  StoreRole,
  StoreUnit,
  StoreUserRecord,
  TenantStatus,
} from '../domain/types';

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const errObj = data as { error?: string; authRequired?: boolean; tenantRequired?: boolean };
    const err = new Error(errObj.error || `Erro HTTP ${res.status}`) as Error & {
      status?: number;
      authRequired?: boolean;
      tenantRequired?: boolean;
    };
    err.status = res.status;
    err.authRequired = errObj.authRequired;
    err.tenantRequired = errObj.tenantRequired;
    throw err;
  }

  return data as T;
}

export const api = {
  // --- Auth & Session ---
  getAuthStatus: () =>
    request<{
      needsBootstrap: boolean;
      authenticated: boolean;
      session: ActiveSessionContext | null;
      existingStores?: Array<{ id: string; name: string; location: string; isPrimary: boolean }>;
    }>('/api/auth/status'),

  bootstrapPlatform: (payload: {
    email: string;
    password: string;
    displayName: string;
    tenantId?: string;
    createNewStore?: boolean;
    storeName?: string;
    storeLocation?: string;
  }) =>
    request<{ authenticated: boolean; session: ActiveSessionContext | null }>(
      '/api/auth/bootstrap',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  login: (email: string, password: string) =>
    request<{ authenticated: boolean; session: ActiveSessionContext | null }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean; authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  switchTenant: (tenantId: string) =>
    request<{ session: ActiveSessionContext | null }>('/api/auth/switch-tenant', {
      method: 'POST',
      body: JSON.stringify({ tenantId }),
    }),

  exitSupportSession: () =>
    request<{ session: ActiveSessionContext | null }>('/api/auth/exit-support', {
      method: 'POST',
    }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  previewInvite: (token: string) =>
    request<{
      tenantName: string;
      tenantLocation: string;
      maskedEmail: string;
      email: string;
      role: StoreRole;
      status: string;
      expiresAt: string;
      accountExists: boolean;
    }>(`/api/auth/invite/${encodeURIComponent(token)}`),

  acceptInvite: (token: string, payload: { displayName?: string; password: string }) =>
    request<{ authenticated: boolean; session: ActiveSessionContext | null }>(
      `/api/auth/invite/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  checkResetToken: (token: string) =>
    request<{ valid: boolean; maskedEmail?: string; expiresAt?: string; error?: string }>(
      `/api/auth/reset-password/${encodeURIComponent(token)}`
    ),

  completeResetPassword: (token: string, password: string) =>
    request<{ ok: boolean }>(`/api/auth/reset-password/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  // --- Tenant Operational Data ---
  getBootstrap: () => request<AppSnapshot>('/api/bootstrap'),

  markNotificationsRead: (id?: string) =>
    request<{ ok: boolean; snapshot: AppSnapshot }>('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(id ? { id } : {}),
    }),

  addPurchase: (payload: {
    flavorId: string;
    qty: number;
    expiryDate: string;
    entryDate: string;
    totalCost?: number | null;
    notes?: string;
  }) =>
    request<{ lotId: string; opId: string; snapshot: AppSnapshot }>('/api/entries/purchase', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addLoanIn: (payload: {
    partnerStoreId: string;
    flavorId: string;
    qty: number;
    expiryDate: string;
    entryDate: string;
    notes?: string;
  }) =>
    request<{ lotId: string; loanId: string; opId: string; snapshot: AppSnapshot }>(
      '/api/entries/loan-in',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  submitDailySales: (payload: {
    saleDate: string;
    items: Array<{
      flavorId: string;
      qtySold: number;
      qtyDayShift?: number | null;
      qtyNightShift?: number | null;
    }>;
    notes?: string;
  }) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/sales/daily', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createLoanOut: (payload: {
    partnerStoreId: string;
    flavorId: string;
    lotId: string;
    qty: number;
    loanDate: string;
    notes?: string;
  }) =>
    request<{ loanId: string; opId: string; snapshot: AppSnapshot }>('/api/loans/out', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  registerLoanReturn: (payload: {
    loanId: string;
    qtyReturned: number;
    returnDate: string;
    expiryDate?: string;
    lotId?: string;
    notes?: string;
  }) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/loans/return', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  correctOperation: (payload: {
    operationId: string;
    reason: string;
    adjustQty?: number | null;
  }) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/operations/correct', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- Losses & Auto-Expiry ---
  getLosses: (params?: {
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    flavorId?: string;
    lotId?: string;
    reason?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.startDate) qs.set('startDate', params.startDate);
    if (params?.endDate) qs.set('endDate', params.endDate);
    if (params?.categoryId) qs.set('categoryId', params.categoryId);
    if (params?.flavorId) qs.set('flavorId', params.flavorId);
    if (params?.lotId) qs.set('lotId', params.lotId);
    if (params?.reason) qs.set('reason', params.reason);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ losses: InventoryLossRecord[] }>(`/api/losses${suffix}`);
  },

  recordManualLoss: (payload: {
    lotId: string;
    qty: number;
    reason: LossReason;
    notes: string;
  }) =>
    request<{ lossId: string; opId: string; snapshot: AppSnapshot }>('/api/losses/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reverseLoss: (lossId: string, reason: string) =>
    request<{ ok: true; snapshot: AppSnapshot }>(
      `/api/losses/${encodeURIComponent(lossId)}/reverse`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  runExpiryCheck: () =>
    request<{
      summary: {
        checkedDate: string;
        timezone: string;
        lotsProcessed: number;
        unitsWrittenOff: number;
        status: 'success' | 'failed';
        errorMessage: string | null;
      };
      snapshot: AppSnapshot;
    }>('/api/losses/run-check', { method: 'POST' }),

  // --- Inter-Store Transfers ---
  createTransfer: (payload: {
    destinationTenantId: string;
    sourceLotId: string;
    qty: number;
    reason?: string;
    notes?: string;
    sendNow?: boolean;
  }) =>
    request<{ transferId: string; transferCode: string; snapshot: AppSnapshot }>('/api/transfers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendTransfer: (transferId: string) =>
    request<{ ok: true; snapshot: AppSnapshot }>(
      `/api/transfers/${encodeURIComponent(transferId)}/send`,
      { method: 'POST' }
    ),

  receiveTransfer: (transferId: string, payload: { qtyReceived: number; notes?: string }) =>
    request<{ ok: true; snapshot: AppSnapshot }>(
      `/api/transfers/${encodeURIComponent(transferId)}/receive`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  closeTransfer: (transferId: string, payload: { action: 'cancel' | 'reject'; notes?: string }) =>
    request<{ ok: true; snapshot: AppSnapshot }>(
      `/api/transfers/${encodeURIComponent(transferId)}/close`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // --- Settings & Catalog ---
  updateSettings: (payload: {
    storeName?: string;
    storeLocation?: string;
    storeInternalCode?: string;
    storeContactEmail?: string;
    storeContactPhone?: string;
    timezone?: string;
    shiftSplitDayPct: number;
    shiftHoursLabel?: string;
    alertThresholds: { criticalDays: number; warningDays: number; attentionDays: number };
    rolePermissions?: Partial<RolePermissionsConfig>;
  }) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  addCategory: (name: string) =>
    request<{ id: string; snapshot: AppSnapshot }>('/api/catalog/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  addFlavor: (payload: {
    categoryId: string;
    name: string;
    dailyCapacity: number;
    sellingPrice?: number | null;
  }) =>
    request<{ id: string; snapshot: AppSnapshot }>('/api/catalog/flavors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFlavor: (
    id: string,
    payload: { sellingPrice?: number | null; dailyCapacity?: number; active?: boolean }
  ) =>
    request<{ ok: true; snapshot: AppSnapshot }>(`/api/catalog/flavors/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  resetDemo: () =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/demo/reset', { method: 'POST' }),

  clearDemo: () =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/demo/clear', { method: 'POST' }),

  getBackup: () =>
    request<{
      exportedAt: string;
      app: string;
      tenantId: string;
      tenantName: string;
      version: number;
      data: AppSnapshot;
    }>('/api/backup'),

  restoreBackup: (payload: unknown) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAuditLogs: () => request<{ logs: AuditLogEntry[] }>('/api/audit-logs'),

  // --- Store User Management ---
  getStoreUsers: () =>
    request<{ users: StoreUserRecord[]; invitations: StoreInvitationRecord[] }>('/api/users'),

  inviteUser: (payload: { email: string; role: StoreRole }) =>
    request<{ id: string; invitePath: string; expiresAt: string }>('/api/users/invite', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeInvitation: (id: string) =>
    request<{ ok: boolean }>(`/api/users/invitations/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    }),

  updateStoreUser: (
    membershipId: string,
    payload: { role?: StoreRole; status?: 'active' | 'suspended' | 'revoked' }
  ) =>
    request<{ ok: boolean }>(`/api/users/${encodeURIComponent(membershipId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  generateUserResetLink: (userId: string) =>
    request<{ resetPath: string; expiresAt: string }>(
      `/api/users/${encodeURIComponent(userId)}/reset-link`,
      { method: 'POST' }
    ),

  // --- Platform Admin Console ---
  getPlatformOverview: () =>
    request<{
      stores: PlatformStoreSummary[];
      users: PlatformUserSummary[];
      auditLogs: AuditLogEntry[];
    }>('/api/platform/overview'),

  createPlatformStore: (payload: {
    name: string;
    location?: string;
    internalCode?: string;
    contactEmail?: string;
    contactPhone?: string;
    isDemo?: boolean;
  }) =>
    request<{ id: string; store: StoreUnit }>('/api/platform/stores', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePlatformStore: (
    id: string,
    payload: { name?: string; location?: string; status?: TenantStatus }
  ) =>
    request<{ ok: boolean; store: StoreUnit }>(`/api/platform/stores/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  assignPlatformMembership: (payload: { email: string; tenantId: string; role: StoreRole }) =>
    request<{ ok: boolean }>('/api/platform/memberships', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  invitePlatformStoreUser: (tenantId: string, payload: { email: string; role: StoreRole }) =>
    request<{ id: string; invitePath: string; expiresAt: string }>(
      `/api/platform/stores/${encodeURIComponent(tenantId)}/invite`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  generatePlatformResetLink: (userId: string) =>
    request<{ resetPath: string; expiresAt: string }>(
      `/api/platform/users/${encodeURIComponent(userId)}/reset-link`,
      { method: 'POST' }
    ),

  enterSupportAccess: (tenantId: string, reason: string) =>
    request<{ session: ActiveSessionContext | null }>(
      `/api/platform/stores/${encodeURIComponent(tenantId)}/support-access`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),
};
