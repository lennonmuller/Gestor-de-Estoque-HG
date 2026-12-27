import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, KeyRound, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../api/client';
import type { ActiveSessionContext, StoreRole } from '../domain/types';

type AuthMode = 'login' | 'forgot' | 'bootstrap' | 'invite' | 'reset';

const ROLE_LABELS: Record<StoreRole, string> = {
  admin: 'Administrador da Loja',
  manager: 'Gerente',
  operator: 'Operador / Funcionário',
  readonly: 'Visualização (Leitura)',
};

export function AuthView({
  needsBootstrap,
  existingStores = [],
  inviteToken,
  resetToken,
  onAuthenticated,
  onBackToLanding,
  onClearUrlTokens,
}: {
  needsBootstrap: boolean;
  existingStores?: Array<{ id: string; name: string; location: string; isPrimary: boolean }>;
  inviteToken: string | null;
  resetToken: string | null;
  onAuthenticated: (session: ActiveSessionContext) => void;
  onBackToLanding?: () => void;
  onClearUrlTokens: () => void;
}) {
  const initialMode: AuthMode = inviteToken
    ? 'invite'
    : resetToken
      ? 'reset'
      : needsBootstrap
        ? 'bootstrap'
        : 'login';

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [selectedTenantId, setSelectedTenantId] = useState<string>(() =>
    existingStores.length > 0 ? existingStores[0].id : '__new__'
  );
  const [storeName, setStoreName] = useState('Honest Greens - Bairro Azul');
  const [storeLocation, setStoreLocation] = useState('Lisboa');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [inviteInfo, setInviteInfo] = useState<{
    tenantName: string;
    tenantLocation: string;
    email: string;
    maskedEmail: string;
    role: StoreRole;
    status: string;
    accountExists: boolean;
  } | null>(null);

  const [resetInfo, setResetInfo] = useState<{
    valid: boolean;
    maskedEmail?: string;
  } | null>(null);

  useEffect(() => {
    setError(null);
    setSuccessMsg(null);
    if (inviteToken) {
      setMode('invite');
      api
        .previewInvite(inviteToken)
        .then((data) => {
          setInviteInfo(data);
          setEmail(data.email);
        })
        .catch((err: Error) => {
          setError(err.message || 'Convite inválido.');
        });
    } else if (resetToken) {
      setMode('reset');
      api
        .checkResetToken(resetToken)
        .then((data) => {
          setResetInfo(data);
          if (!data.valid) setError(data.error || 'Link de recuperação inválido.');
        })
        .catch((err: Error) => {
          setError(err.message || 'Link de recuperação inválido.');
        });
    } else if (needsBootstrap) {
      setMode('bootstrap');
    }
  }, [inviteToken, resetToken, needsBootstrap]);

  const [storeSelectionTouched, setStoreSelectionTouched] = useState(false);

  useEffect(() => {
    if (!storeSelectionTouched && existingStores.length > 0 && selectedTenantId === '__new__') {
      setSelectedTenantId(existingStores[0].id);
    }
  }, [existingStores, selectedTenantId, storeSelectionTouched]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.login(email, password);
      if (res.session) onAuthenticated(res.session);
    } catch (err) {
      setError((err as Error).message || 'Não foi possível iniciar sessão.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    const creatingNew = existingStores.length === 0 || selectedTenantId === '__new__';
    if (creatingNew && !storeName.trim()) {
      setError('Indique o nome da unidade inicial.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.bootstrapPlatform({
        email,
        password,
        displayName,
        tenantId: creatingNew ? undefined : selectedTenantId,
        createNewStore: creatingNew,
        storeName: creatingNew ? storeName.trim() : undefined,
        storeLocation: creatingNew ? storeLocation.trim() : undefined,
      });
      if (res.session) onAuthenticated(res.session);
    } catch (err) {
      setError((err as Error).message || 'Erro ao criar conta inicial.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.forgotPassword(email);
      setSuccessMsg(res.message);
    } catch (err) {
      setError((err as Error).message || 'Erro ao registar pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteToken) return;
    setError(null);
    if (!inviteInfo?.accountExists && password !== confirmPassword) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.acceptInvite(inviteToken, {
        displayName: inviteInfo?.accountExists ? undefined : displayName,
        password,
      });
      onClearUrlTokens();
      if (res.session) onAuthenticated(res.session);
    } catch (err) {
      setError((err as Error).message || 'Não foi possível aceitar o convite.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetToken) return;
    setError(null);
    if (password !== confirmPassword) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    setSubmitting(true);
    try {
      await api.completeResetPassword(resetToken, password);
      setSuccessMsg('Palavra-passe atualizada com sucesso. Já pode iniciar sessão.');
      setPassword('');
      setConfirmPassword('');
      onClearUrlTokens();
      setMode('login');
    } catch (err) {
      setError((err as Error).message || 'Não foi possível redefinir a palavra-passe.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F5F0] text-[#1A241E]">
      <header className="flex items-center justify-between border-b border-[#E2DFD5] bg-white/90 px-6 py-4 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1E4D3B] text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="font-display text-sm font-bold text-[#1E4D3B]">
              Gestor de Estoque de Sumos
            </div>
            <div className="text-[11px] text-[#5B665F]">Plataforma Multi-Unidade Segura</div>
          </div>
        </div>
        {onBackToLanding ? (
          <button
            type="button"
            onClick={onBackToLanding}
            className="pressable inline-flex items-center gap-1.5 rounded-lg border border-[#E2DFD5] px-3 py-1.5 text-xs font-medium text-[#1A241E] hover:bg-[#EFECE4]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Apresentação</span>
          </button>
        ) : null}
      </header>

      <div className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md rounded-2xl border border-[#E2DFD5] bg-white p-6 shadow-sm sm:p-8">
          {error ? (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
            >
              {error}
            </div>
          ) : null}

          {successMsg ? (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs text-[#166534]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          ) : null}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#1E4D3B]">
                  <Lock className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Acesso Reservado
                  </span>
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight">Iniciar sessão</h1>
                <p className="text-xs text-[#5B665F]">
                  Entre com as suas credenciais individuais para aceder ao ambiente da sua unidade.
                </p>
              </div>

              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-[#5B665F]">
                  Email profissional
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  placeholder="nome@unidade.pt"
                />
              </div>

              <div>
                <label htmlFor="login-pass" className="block text-xs font-semibold text-[#5B665F]">
                  Palavra-passe
                </label>
                <input
                  id="login-pass"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="pressable w-full rounded-lg bg-[#1E4D3B] py-3 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
              >
                {submitting ? 'A validar...' : 'Entrar na unidade'}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSuccessMsg(null);
                    setMode('forgot');
                  }}
                  className="text-xs font-medium text-[#1E4D3B] underline hover:no-underline"
                >
                  Esqueci a palavra-passe
                </button>
              </div>
            </form>
          ) : null}

          {mode === 'forgot' ? (
            <form onSubmit={handleForgot} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#1E4D3B]">
                  <KeyRound className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Recuperação Segura
                  </span>
                </div>
                <h1 className="font-display text-xl font-bold">Pedir link de redefinição</h1>
                <p className="text-xs leading-relaxed text-[#5B665F]">
                  Sem servidor de email externo (SMTP), o pedido gera uma notificação interna para o
                  Administrador da sua unidade criar um link seguro de uso único.
                </p>
              </div>

              <div>
                <label htmlFor="forgot-email" className="block text-xs font-semibold text-[#5B665F]">
                  Email da conta
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  placeholder="nome@unidade.pt"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="pressable w-full rounded-lg bg-[#1E4D3B] py-3 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
              >
                {submitting ? 'A registar...' : 'Notificar administrador'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMsg(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs font-medium text-[#5B665F] hover:text-[#1A241E]"
              >
                Voltar ao início de sessão
              </button>
            </form>
          ) : null}

          {mode === 'bootstrap' ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#1E4D3B]">
                  <ShieldCheck className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Primeiro Arranque
                  </span>
                </div>
                <h1 className="font-display text-xl font-bold">
                  Criar Administrador da Plataforma
                </h1>
                <p className="text-xs leading-relaxed text-[#5B665F]">
                  Não existem contas configuradas. Defina o primeiro administrador para proteger a
                  plataforma e gerir os acessos da unidade migrada.
                </p>
              </div>

              <div>
                <label htmlFor="boot-name" className="block text-xs font-semibold text-[#5B665F]">
                  Nome de identificação
                </label>
                <input
                  id="boot-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  placeholder="Ex.: Administrador Operacional"
                />
              </div>

              <div>
                <label htmlFor="boot-email" className="block text-xs font-semibold text-[#5B665F]">
                  Email do administrador
                </label>
                <input
                  id="boot-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  placeholder="admin@unidade.pt"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="boot-pass" className="block text-xs font-semibold text-[#5B665F]">
                    Palavra-passe (mín. 10)
                  </label>
                  <input
                    id="boot-pass"
                    type="password"
                    required
                    minLength={10}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="boot-pass2"
                    className="block text-xs font-semibold text-[#5B665F]"
                  >
                    Confirmar
                  </label>
                  <input
                    id="boot-pass2"
                    type="password"
                    required
                    minLength={10}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm outline-none focus:border-[#1E4D3B] focus:bg-white"
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] p-3.5">
                <div className="text-xs font-semibold text-[#1A241E]">
                  Qual é a sua unidade inicial?
                </div>
                {existingStores.length > 0 ? (
                  <div>
                    <label htmlFor="boot-unit" className="block text-[11px] font-medium text-[#5B665F]">
                      Escolha uma unidade já existente ou crie uma nova
                    </label>
                    <select
                      id="boot-unit"
                      value={selectedTenantId}
                      onChange={(e) => {
                        setStoreSelectionTouched(true);
                        setSelectedTenantId(e.target.value);
                      }}
                      className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm outline-none focus:border-[#1E4D3B]"
                    >
                      {existingStores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                          {s.location ? ` · ${s.location}` : ''}
                          {s.isPrimary ? ' (dados migrados)' : ''}
                        </option>
                      ))}
                      <option value="__new__">+ Criar uma nova unidade</option>
                    </select>
                  </div>
                ) : null}

                {existingStores.length === 0 || selectedTenantId === '__new__' ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="boot-store-name" className="block text-[11px] font-semibold text-[#5B665F]">
                        Nome da unidade
                      </label>
                      <input
                        id="boot-store-name"
                        type="text"
                        required
                        value={storeName}
                        onChange={(e) => setStoreName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm outline-none focus:border-[#1E4D3B]"
                        placeholder="Ex.: Honest Greens Chiado"
                      />
                    </div>
                    <div>
                      <label htmlFor="boot-store-loc" className="block text-[11px] font-semibold text-[#5B665F]">
                        Localização
                      </label>
                      <input
                        id="boot-store-loc"
                        type="text"
                        value={storeLocation}
                        onChange={(e) => setStoreLocation(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-white px-3 text-sm outline-none focus:border-[#1E4D3B]"
                        placeholder="Ex.: Lisboa"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] leading-relaxed text-[#5B665F]">
                    A sua conta será associada explicitamente à unidade escolhida acima (poderá
                    adicionar e alternar entre mais lojas depois na Consola da Plataforma).
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="pressable w-full rounded-lg bg-[#1E4D3B] py-3 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
              >
                {submitting ? 'A configurar...' : 'Concluir configuração inicial'}
              </button>
            </form>
          ) : null}

          {mode === 'invite' ? (
            <form onSubmit={handleAcceptInvite} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#1E4D3B]">
                  <UserPlus className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Convite de Acesso
                  </span>
                </div>
                <h1 className="font-display text-xl font-bold">Ativar acesso à unidade</h1>
                {inviteInfo ? (
                  <p className="text-xs text-[#5B665F]">
                    Foi convidado para <strong>{inviteInfo.tenantName}</strong> (
                    {inviteInfo.tenantLocation}) com perfil{' '}
                    <strong>{ROLE_LABELS[inviteInfo.role]}</strong>.
                  </p>
                ) : (
                  <p className="text-xs text-[#5B665F]">A validar convite...</p>
                )}
              </div>

              {inviteInfo && inviteInfo.status === 'pending' ? (
                <>
                  <div className="rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 py-2 text-xs">
                    Email convidado: <strong className="font-mono">{inviteInfo.maskedEmail}</strong>
                  </div>

                  {!inviteInfo.accountExists ? (
                    <div>
                      <label htmlFor="inv-name" className="block text-xs font-semibold text-[#5B665F]">
                        Nome de exibição
                      </label>
                      <input
                        id="inv-name"
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label htmlFor="inv-pass" className="block text-xs font-semibold text-[#5B665F]">
                      {inviteInfo.accountExists
                        ? 'Confirme a sua palavra-passe atual'
                        : 'Defina uma palavra-passe (mín. 10 caracteres)'}
                    </label>
                    <input
                      id="inv-pass"
                      type="password"
                      required
                      minLength={inviteInfo.accountExists ? 1 : 10}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
                    />
                  </div>

                  {!inviteInfo.accountExists ? (
                    <div>
                      <label
                        htmlFor="inv-pass2"
                        className="block text-xs font-semibold text-[#5B665F]"
                      >
                        Confirmar palavra-passe
                      </label>
                      <input
                        id="inv-pass2"
                        type="password"
                        required
                        minLength={10}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
                      />
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="pressable w-full rounded-lg bg-[#1E4D3B] py-3 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
                  >
                    {submitting ? 'A ativar...' : 'Aceitar convite e entrar'}
                  </button>
                </>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  onClearUrlTokens();
                  setError(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs font-medium text-[#5B665F] hover:text-[#1A241E]"
              >
                Voltar ao início de sessão
              </button>
            </form>
          ) : null}

          {mode === 'reset' ? (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#1E4D3B]">
                  <KeyRound className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Redefinir Palavra-passe
                  </span>
                </div>
                <h1 className="font-display text-xl font-bold">Nova palavra-passe</h1>
                {resetInfo?.maskedEmail ? (
                  <p className="text-xs text-[#5B665F]">
                    Conta: <strong className="font-mono">{resetInfo.maskedEmail}</strong>
                  </p>
                ) : null}
              </div>

              {resetInfo?.valid ? (
                <>
                  <div>
                    <label htmlFor="rst-pass" className="block text-xs font-semibold text-[#5B665F]">
                      Nova palavra-passe (mín. 10 caracteres)
                    </label>
                    <input
                      id="rst-pass"
                      type="password"
                      required
                      minLength={10}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rst-pass2"
                      className="block text-xs font-semibold text-[#5B665F]"
                    >
                      Confirmar palavra-passe
                    </label>
                    <input
                      id="rst-pass2"
                      type="password"
                      required
                      minLength={10}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1 h-10 w-full rounded-lg border border-[#E2DFD5] bg-[#FAF9F6] px-3 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="pressable w-full rounded-lg bg-[#1E4D3B] py-3 text-sm font-semibold text-white hover:bg-[#163B2D] disabled:opacity-60"
                  >
                    {submitting ? 'A guardar...' : 'Atualizar palavra-passe'}
                  </button>
                </>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  onClearUrlTokens();
                  setError(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs font-medium text-[#5B665F] hover:text-[#1A241E]"
              >
                Voltar ao início de sessão
              </button>
            </form>
          ) : null}
        </div>
      </div>

      <footer className="py-4 text-center text-[11px] text-[#5B665F]">
        Iniciativa operacional independente. Não é um produto oficial da Honest Greens.
      </footer>
    </div>
  );
}
