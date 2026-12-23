import type { AppSnapshot } from '../domain/types';

// Session token held strictly in memory (never localStorage / sessionStorage)
let memoryToken: string | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

export function getMemoryToken(): string | null {
  return memoryToken;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const errObj = data as { error?: string; authRequired?: boolean };
    const err = new Error(errObj.error || `Erro HTTP ${res.status}`) as Error & {
      status?: number;
      authRequired?: boolean;
    };
    err.status = res.status;
    err.authRequired = errObj.authRequired;
    throw err;
  }

  return data as T;
}

export const api = {
  getAuthStatus: () =>
    request<{ authRequired: boolean; authenticated: boolean; envManaged: boolean }>(
      '/api/auth/status'
    ),

  login: async (passcode: string) => {
    const res = await request<{ token: string; authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setMemoryToken(res.token);
    return res;
  },

  claimPasscode: async (passcode: string) => {
    const res = await request<{ token: string; authenticated: boolean; authRequired: boolean }>(
      '/api/auth/claim',
      {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      }
    );
    setMemoryToken(res.token);
    return res;
  },

  logout: async () => {
    await request('/api/auth/logout', { method: 'POST' });
    setMemoryToken(null);
  },

  disableAuth: () =>
    request<{ ok: boolean; authRequired: boolean }>('/api/auth/disable', {
      method: 'POST',
    }),

  getBootstrap: () => request<AppSnapshot>('/api/bootstrap'),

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

  updateSettings: (payload: {
    shiftSplitDayPct: number;
    alertThresholds: { criticalDays: number; warningDays: number; attentionDays: number };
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

  addStore: (payload: { name: string; city?: string }) =>
    request<{ id: string; snapshot: AppSnapshot }>('/api/stores', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetDemo: () =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/demo/reset', { method: 'POST' }),

  clearDemo: () =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/demo/clear', { method: 'POST' }),

  getBackup: () =>
    request<{ exportedAt: string; app: string; version: number; data: AppSnapshot }>('/api/backup'),

  restoreBackup: (payload: unknown) =>
    request<{ ok: true; snapshot: AppSnapshot }>('/api/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
