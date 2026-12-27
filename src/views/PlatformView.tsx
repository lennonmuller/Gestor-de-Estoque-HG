import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Eye,
  KeyRound,
  Plus,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { api } from '../api/client';
import { AnimatedDialog } from '../components/Motion';
import type {
  ActiveSessionContext,
  AuditLogEntry,
  PlatformStoreSummary,
  PlatformUserSummary,
  StoreRole,
} from '../domain/types';

export function PlatformView({
  onEnterSupport,
}: {
  onEnterSupport: (session: ActiveSessionContext) => void;
}) {
  const [stores, setStores] = useState<PlatformStoreSummary[]>([]);
  const [users, setUsers] = useState<PlatformUserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [tab, setTab] = useState<'stores' | 'users' | 'audit'>('stores');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = useState<{ label: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // New store form
  const [storeName, setStoreName] = useState('');
  const [storeLocation, setStoreLocation] = useState('Lisboa');
  const [storeCode, setStoreCode] = useState('');
  const [storeDemo, setStoreDemo] = useState(false);

  // Invite to specific store
  const [inviteStoreId, setInviteStoreId] = useState<string>('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<StoreRole>('admin');

  // Support access modal
  const [supportTarget, setSupportTarget] = useState<PlatformStoreSummary | null>(null);
  const [supportReason, setSupportReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getPlatformOverview();
      setStores(data.stores);
      setUsers(data.users);
      setAuditLogs(data.auditLogs);
      if (!inviteStoreId && data.stores.length > 0) {
        setInviteStoreId(data.stores[0].id);
      }
    } catch (err) {
      setError((err as Error).message || 'Erro ao carregar consola da plataforma.');
    } finally {
      setLoading(false);
    }
  }, [inviteStoreId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createPlatformStore({
        name: storeName,
        location: storeLocation,
        internalCode: storeCode,
        isDemo: storeDemo,
      });
      setStoreName('');
      setStoreCode('');
      setStoreDemo(false);
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao criar unidade.');
    }
  };

  const handleToggleStore = async (s: PlatformStoreSummary) => {
    setError(null);
    try {
      await api.updatePlatformStore(s.id, {
        status: s.status === 'active' ? 'inactive' : 'active',
      });
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao atualizar estado da unidade.');
    }
  };

  const handlePlatformInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteStoreId) return;
    setError(null);
    try {
      const res = await api.invitePlatformStoreUser(inviteStoreId, {
        email: inviteEmail,
        role: inviteRole,
      });
      setGeneratedLink({
        label: `Convite gerado para ${inviteEmail}`,
        url: `${window.location.origin}${res.invitePath}`,
      });
      setInviteEmail('');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao criar convite.');
    }
  };

  const handleSupportConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportTarget) return;
    setError(null);
    try {
      const res = await api.enterSupportAccess(supportTarget.id, supportReason);
      setSupportTarget(null);
      setSupportReason('');
      if (res.session) onEnterSupport(res.session);
    } catch (err) {
      setError((err as Error).message || 'Erro ao iniciar acesso de suporte.');
    }
  };

  const handleResetLink = async (userId: string, email: string) => {
    setError(null);
    try {
      const res = await api.generatePlatformResetLink(userId);
      setGeneratedLink({
        label: `Link de redefinição para ${email} (válido 1h)`,
        url: `${window.location.origin}${res.resetPath}`,
      });
    } catch (err) {
      setError((err as Error).message || 'Erro ao gerar link de redefinição.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1A241E]">Consola da Plataforma</h2>
          <p className="text-sm text-[#5B665F]">
            Gestão global de unidades e acessos. Os dados operacionais de cada loja permanecem
            isolados por defeito.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#E2DFD5] bg-white p-1">
          {[
            { id: 'stores', label: `Lojas (${stores.length})` },
            { id: 'users', label: `Contas (${users.length})` },
            { id: 'audit', label: 'Auditoria Global' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as 'stores' | 'users' | 'audit')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                tab === item.id ? 'bg-[#1E4D3B] text-white' : 'text-[#5B665F] hover:text-[#1A241E]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-[#FDBA74] bg-[#FFF7ED] px-4 py-3 text-xs text-[#9A3412]">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Privacidade multi-tenant ativa: esta consola não lê estoque, vendas nem relatórios das
          unidades. Qualquer inspeção de suporte exige justificação escrita, fica limitada a 30
          minutos em modo leitura e é notificada ao Administrador da loja.
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          {error}
        </div>
      ) : null}

      {generatedLink ? (
        <div className="rounded-xl border border-[#1E4D3B]/25 bg-[#F2F6F4] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1E4D3B]">{generatedLink.label}</span>
            <button
              type="button"
              onClick={() => setGeneratedLink(null)}
              className="text-xs text-[#5B665F]"
            >
              Fechar
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              value={generatedLink.url}
              className="h-9 flex-1 rounded-lg border border-[#E2DFD5] bg-white px-3 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => void handleCopy(generatedLink.url)}
              className="pressable inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copiado' : 'Copiar link'}</span>
            </button>
          </div>
        </div>
      ) : null}

      {tab === 'stores' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateStore}
            className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <Plus className="h-4 w-4 text-[#1E4D3B]" />
              <span>Adicionar nova unidade</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                required
                placeholder="Nome (ex.: Honest Greens Chiado)"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              />
              <input
                type="text"
                placeholder="Localização (ex.: Lisboa)"
                value={storeLocation}
                onChange={(e) => setStoreLocation(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              />
              <input
                type="text"
                placeholder="Código interno (ex.: HG-CHD)"
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              />
              <button
                type="submit"
                className="pressable h-10 rounded-lg bg-[#1E4D3B] px-4 text-xs font-semibold text-white hover:bg-[#163B2D]"
              >
                Criar unidade
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#5B665F]">
              <input
                type="checkbox"
                checked={storeDemo}
                onChange={(e) => setStoreDemo(e.target.checked)}
              />
              <span>Marcar como unidade de demonstração (separa dados demo de dados reais)</span>
            </label>
          </form>

          <form
            onSubmit={handlePlatformInvite}
            className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <UserPlus className="h-4 w-4 text-[#1E4D3B]" />
              <span>Emitir convite de administrador / utilizador</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <select
                value={inviteStoreId}
                onChange={(e) => setInviteStoreId(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                type="email"
                required
                placeholder="email@unidade.pt"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as StoreRole)}
                className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
              >
                <option value="admin">Administrador da Loja</option>
                <option value="manager">Gerente</option>
                <option value="operator">Operador</option>
                <option value="readonly">Visualização</option>
              </select>
              <button
                type="submit"
                className="pressable h-10 rounded-lg border border-[#1E4D3B] bg-white px-4 text-xs font-semibold text-[#1E4D3B] hover:bg-[#F2F6F4]"
              >
                Gerar convite
              </button>
            </div>
          </form>

          {loading ? (
            <div className="rounded-xl border border-[#E2DFD5] bg-white p-6 text-sm text-[#5B665F]">
              A carregar unidades...
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E2DFD5] bg-white">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
                  <tr>
                    <th className="px-4 py-3">Unidade</th>
                    <th className="px-4 py-3">Código</th>
                    <th className="px-4 py-3">Utilizadores</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4]">
                  {stores.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Building2 className="h-4 w-4 text-[#1E4D3B]" />
                          <div>
                            <div className="font-semibold text-[#1A241E]">
                              {s.name}
                              {s.isDemo ? (
                                <span className="ml-2 rounded border border-[#FDBA74] bg-[#FFF7ED] px-1.5 py-0.5 text-[10px] font-semibold text-[#9A3412]">
                                  DEMO
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[#5B665F]">{s.location}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#5B665F]">
                        {s.internalCode}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {s.activeUsersCount} ativos · {s.pendingInvitesCount} convites
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            s.status === 'active'
                              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                          }`}
                        >
                          {s.status === 'active' ? 'Ativa' : 'Desativada'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSupportTarget(s)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E2DFD5] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE4]"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Suporte</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStore(s)}
                            className="rounded-md border border-[#E2DFD5] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE4]"
                          >
                            {s.status === 'active' ? 'Desativar' : 'Ativar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {tab === 'users' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DFD5] bg-white">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
              <tr>
                <th className="px-4 py-3">Utilizador</th>
                <th className="px-4 py-3">Associações</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-[#1A241E]">
                      {u.displayName}{' '}
                      {u.isPlatformAdmin ? (
                        <span className="ml-1 rounded border border-[#1E4D3B]/30 bg-[#F2F6F4] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E4D3B]">
                          PLATAFORMA
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[#5B665F]">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 text-[#5B665F]">
                    {u.memberships.length === 0
                      ? 'Nenhuma unidade'
                      : u.memberships
                          .map((m) => `${m.tenantName} (${m.role}/${m.status})`)
                          .join(' · ')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleResetLink(u.id, u.email)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E2DFD5] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE4]"
                    >
                      <KeyRound className="h-3 w-3" />
                      <span>Link reset</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === 'audit' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DFD5] bg-white">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
              <tr>
                <th className="px-3 py-2.5">Data</th>
                <th className="px-3 py-2.5">Unidade</th>
                <th className="px-3 py-2.5">Ação</th>
                <th className="px-3 py-2.5">ID Autor</th>
                <th className="px-3 py-2.5">Motivo / Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-3 py-2 whitespace-nowrap text-[#5B665F]">
                    {new Date(log.createdAt).toLocaleString('pt-PT')}
                  </td>
                  <td className="px-3 py-2 font-mono text-[#5B665F]">{log.tenantId || 'global'}</td>
                  <td className="px-3 py-2 font-mono font-medium">{log.action}</td>
                  <td className="px-3 py-2 font-mono text-[#5B665F]">
                    {log.actorUserId || 'sistema'}
                  </td>
                  <td className="px-3 py-2 text-[#5B665F]">
                    {log.reason || log.resourceId || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <AnimatedDialog
        open={Boolean(supportTarget)}
        onClose={() => {
          setSupportTarget(null);
          setSupportReason('');
        }}
        ariaLabel={`Acesso excecional de suporte — ${supportTarget?.name ?? ''}`}
      >
        <form onSubmit={handleSupportConfirm} className="space-y-4">
          <h3 id="support-dialog-title" className="font-display text-lg font-bold text-[#1A241E]">
            Acesso excecional de suporte — {supportTarget?.name}
          </h3>
          <p className="text-xs leading-relaxed text-[#5B665F]">
            Esta sessão temporária (30 min) abre a unidade exclusivamente em{' '}
            <strong>modo leitura</strong>, fica registada em auditoria e envia uma notificação ao
            Administrador da loja.
          </p>
          <div>
            <label htmlFor="support-reason" className="block text-xs font-semibold text-[#5B665F]">
              Justificação obrigatória (mín. 8 caracteres)
            </label>
            <textarea
              id="support-reason"
              required
              minLength={8}
              rows={3}
              value={supportReason}
              onChange={(e) => setSupportReason(e.target.value)}
              placeholder="Ex.: Apoio técnico pedido pela gerência para validar divergência de lote."
              className="mt-1 w-full rounded-lg border border-[#E2DFD5] p-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSupportTarget(null)}
              className="rounded-lg border border-[#E2DFD5] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D]"
            >
              Iniciar inspeção auditada
            </button>
          </div>
        </form>
      </AnimatedDialog>
    </div>
  );
}
