import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Shield,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AuditLogEntry,
  StoreInvitationRecord,
  StoreRole,
  StoreUserRecord,
} from '../domain/types';

const ROLE_LABELS: Record<StoreRole, string> = {
  admin: 'Administrador da Loja',
  manager: 'Gerente',
  operator: 'Operador / Funcionário',
  readonly: 'Visualização (Leitura)',
};

const INVITE_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pendente', cls: 'bg-[#FFF7ED] text-[#9A3412] border-[#FDBA74]' },
  accepted: { label: 'Aceite', cls: 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]' },
  revoked: { label: 'Revogado', cls: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' },
  expired: { label: 'Expirado', cls: 'bg-[#F6F5F0] text-[#5B665F] border-[#E2DFD5]' },
};

export function UsersView({ storeName, currentUserId }: { storeName: string; currentUserId: string }) {
  const [tab, setTab] = useState<'users' | 'invites' | 'audit'>('users');
  const [users, setUsers] = useState<StoreUserRecord[]>([]);
  const [invitations, setInvitations] = useState<StoreInvitationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<StoreRole>('operator');
  const [generatedLink, setGeneratedLink] = useState<{ label: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [userRes, auditRes] = await Promise.all([api.getStoreUsers(), api.getAuditLogs()]);
      setUsers(userRes.users);
      setInvitations(userRes.invitations);
      setAuditLogs(auditRes.logs);
    } catch (err) {
      setError((err as Error).message || 'Erro ao carregar utilizadores.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice('Selecione e copie o link manualmente.');
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await api.inviteUser({ email: inviteEmail, role: inviteRole });
      const fullUrl = `${window.location.origin}${res.invitePath}`;
      setGeneratedLink({
        label: `Convite seguro para ${inviteEmail} (válido 72h)`,
        url: fullUrl,
      });
      setInviteEmail('');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao criar convite.');
    }
  };

  const handleRoleChange = async (membershipId: string, role: StoreRole) => {
    setError(null);
    setNotice(null);
    try {
      await api.updateStoreUser(membershipId, { role });
      setNotice('Nível de acesso atualizado no servidor.');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao atualizar papel.');
    }
  };

  const handleStatusChange = async (
    membershipId: string,
    status: 'active' | 'suspended' | 'revoked'
  ) => {
    setError(null);
    setNotice(null);
    try {
      await api.updateStoreUser(membershipId, { status });
      setNotice('Estado do utilizador atualizado e sessões afetadas revistas.');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao atualizar estado.');
    }
  };

  const handleResetLink = async (userId: string, email: string) => {
    setError(null);
    try {
      const res = await api.generateUserResetLink(userId);
      const fullUrl = `${window.location.origin}${res.resetPath}`;
      setGeneratedLink({
        label: `Link de redefinição de palavra-passe para ${email} (válido 1h)`,
        url: fullUrl,
      });
    } catch (err) {
      setError((err as Error).message || 'Erro ao gerar link de recuperação.');
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setError(null);
    try {
      await api.revokeInvitation(id);
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Erro ao revogar convite.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1A241E]">
            Gestão de Utilizadores — {storeName}
          </h2>
          <p className="text-sm text-[#5B665F]">
            Convide colaboradores, defina níveis de acesso e gere links seguros sem dependência de
            email externo.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#E2DFD5] bg-white p-1">
          {[
            { id: 'users', label: `Utilizadores (${users.length})` },
            { id: 'invites', label: `Convites (${invitations.length})` },
            { id: 'audit', label: 'Auditoria' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as 'users' | 'invites' | 'audit')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-[#1E4D3B] text-white'
                  : 'text-[#5B665F] hover:text-[#1A241E]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs text-[#166534]"
        >
          {notice}
        </div>
      ) : null}

      {generatedLink ? (
        <div className="rounded-xl border border-[#1E4D3B]/25 bg-[#F2F6F4] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1E4D3B]">{generatedLink.label}</span>
            <button
              type="button"
              onClick={() => setGeneratedLink(null)}
              className="text-xs text-[#5B665F] hover:text-[#1A241E]"
            >
              Fechar
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              readOnly
              value={generatedLink.url}
              className="h-9 flex-1 rounded-lg border border-[#E2DFD5] bg-white px-3 font-mono text-xs text-[#1A241E]"
            />
            <button
              type="button"
              onClick={() => void handleCopy(generatedLink.url)}
              className="pressable inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B2D]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copiado' : 'Copiar link'}</span>
            </button>
          </div>
          <p className="text-[11px] text-[#5B665F]">
            Por segurança, este link único não volta a ser apresentado depois de fechar esta faixa.
            Envie-o diretamente ao destinatário por um canal interno seguro.
          </p>
        </div>
      ) : null}

      {/* Invite Form */}
      <form
        onSubmit={handleInvite}
        className="rounded-xl border border-[#E2DFD5] bg-white p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-[#1A241E]">
          <UserPlus className="h-4 w-4 text-[#1E4D3B]" />
          <span>Convidar novo utilizador para {storeName}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_240px_auto]">
          <input
            type="email"
            required
            placeholder="email@colaborador.pt"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as StoreRole)}
            className="h-10 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
          >
            {Object.entries(ROLE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="pressable h-10 rounded-lg bg-[#1E4D3B] px-5 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
          >
            Gerar convite
          </button>
        </div>
      </form>

      {loading ? (
        <div className="rounded-xl border border-[#E2DFD5] bg-white p-6 text-sm text-[#5B665F]">
          A carregar registos...
        </div>
      ) : null}

      {!loading && tab === 'users' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DFD5] bg-white">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
              <tr>
                <th className="px-4 py-3">Utilizador</th>
                <th className="px-4 py-3">Nível de acesso</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {users.map((u) => {
                const isSelf = u.userId === currentUserId;
                return (
                  <tr key={u.membershipId} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-[#5B665F]" />
                        <div>
                          <div className="font-medium text-[#1A241E]">
                            {u.displayName || 'Sem nome'}
                            {isSelf ? (
                              <span className="ml-2 text-[11px] font-normal text-[#1E4D3B]">
                                (Eu)
                              </span>
                            ) : null}
                          </div>
                          <div className="font-mono text-[11px] text-[#5B665F]">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u.membershipId, e.target.value as StoreRole)}
                        className="h-8 rounded-md border border-[#E2DFD5] bg-white px-2 text-xs font-medium"
                        aria-label={`Papel de ${u.email}`}
                      >
                        {Object.entries(ROLE_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          u.membershipStatus === 'active'
                            ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
                            : u.membershipStatus === 'suspended'
                              ? 'border-[#FDBA74] bg-[#FFF7ED] text-[#9A3412]'
                              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                        }`}
                      >
                        {u.membershipStatus === 'active'
                          ? 'Ativo'
                          : u.membershipStatus === 'suspended'
                            ? 'Suspenso'
                            : 'Revogado'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleResetLink(u.userId, u.email)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E2DFD5] px-2.5 py-1 text-[11px] font-medium text-[#1A241E] hover:bg-[#EFECE4]"
                          title="Gerar link único de redefinição de palavra-passe"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>Reset</span>
                        </button>
                        {u.membershipStatus === 'active' ? (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(u.membershipId, 'suspended')}
                            className="rounded-md border border-[#FDBA74] px-2.5 py-1 text-[11px] font-medium text-[#9A3412] hover:bg-[#FFF7ED]"
                          >
                            Suspender
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(u.membershipId, 'active')}
                            className="rounded-md border border-[#BBF7D0] px-2.5 py-1 text-[11px] font-medium text-[#166534] hover:bg-[#F0FDF4]"
                          >
                            Reativar
                          </button>
                        )}
                        {u.membershipStatus !== 'revoked' ? (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(u.membershipId, 'revoked')}
                            className="rounded-md border border-[#FECACA] px-2.5 py-1 text-[11px] font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
                          >
                            Revogar
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {!loading && tab === 'invites' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E2DFD5] bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
              <tr>
                <th className="px-4 py-3">Email convidado</th>
                <th className="px-4 py-3">Perfil</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Expira em</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {invitations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#5B665F]">
                    Nenhum convite registado nesta unidade.
                  </td>
                </tr>
              ) : (
                invitations.map((inv) => {
                  const st = INVITE_STATUS_LABELS[inv.status] || INVITE_STATUS_LABELS.expired;
                  return (
                    <tr key={inv.id}>
                      <td className="px-4 py-3 font-mono text-xs">{inv.email}</td>
                      <td className="px-4 py-3 text-xs">{ROLE_LABELS[inv.role]}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#5B665F]">
                        {new Date(inv.expiresAt).toLocaleString('pt-PT')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {inv.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] px-2.5 py-1 text-[11px] font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
                          >
                            <XCircle className="h-3 w-3" />
                            <span>Revogar</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#5B665F]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {!loading && tab === 'audit' ? (
        <div className="space-y-2 rounded-xl border border-[#E2DFD5] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#5B665F]">
            <Shield className="h-4 w-4 text-[#1E4D3B]" />
            <span>
              Registo de auditoria RGPD: identifica o autor apenas por ID interno, sem expor dados
              pessoais de clientes ou colaboradores.
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-[#E2DFD5] bg-[#FAF9F6] text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
                <tr>
                  <th className="px-3 py-2">Data</th>
                  <th className="px-3 py-2">Ação</th>
                  <th className="px-3 py-2">ID Interno Autor</th>
                  <th className="px-3 py-2">Motivo / Detalhe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 whitespace-nowrap text-[#5B665F]">
                      {new Date(log.createdAt).toLocaleString('pt-PT')}
                    </td>
                    <td className="px-3 py-2 font-mono font-medium text-[#1A241E]">
                      {log.action}
                    </td>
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
        </div>
      ) : null}
    </div>
  );
}
