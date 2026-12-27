import React from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Package,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { FlowsComparisonChart, HorizontalBarChart } from '../components/Charts';
import type {
  AlertItem,
  AlertSeverity,
  DashboardMetrics,
  NavSectionId,
  WasteMetrics,
} from '../domain/types';

export function DashboardView({
  storeName,
  metrics,
  alerts,
  waste,
  onNavigate,
}: {
  storeName: string;
  metrics: DashboardMetrics;
  alerts: AlertItem[];
  waste: WasteMetrics;
  onNavigate: (tab: NavSectionId) => void;
}) {
  const severityStyles: Record<
    AlertSeverity,
    { label: string; text: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    red: {
      label: 'Crítico',
      text: 'text-[#C53030]',
      icon: AlertCircle,
    },
    orange: {
      label: 'Urgente',
      text: 'text-[#B45309]',
      icon: AlertTriangle,
    },
    yellow: {
      label: 'Atenção',
      text: 'text-[#A16207]',
      icon: AlertTriangle,
    },
    green: {
      label: 'Normal',
      text: 'text-[#15803D]',
      icon: CheckCircle2,
    },
  };

  const totalStockSafe = Math.max(1, metrics.totalAvailable);
  const regularQty = Math.max(0, metrics.totalAvailable - metrics.expiringSoonQty);
  const healthyPct = Math.round((regularQty / totalStockSafe) * 100);

  const formatEuro = (val: number) => `€${val.toFixed(2).replace('.', ',')}`;

  const categoryLiquidKpis = [
    {
      label: 'Cold Pressed',
      value: metrics.coldPressedQty,
      unitPrice: 5.25,
      price: '€5,25/un.',
      totalValue: metrics.coldPressedQty * 5.25,
      pct: Math.round((metrics.coldPressedQty / totalStockSafe) * 100),
      fill: 'liquid-forest-x',
    },
    {
      label: 'Kombucha',
      value: metrics.kombuchaQty,
      unitPrice: 4.45,
      price: '€4,45/un.',
      totalValue: metrics.kombuchaQty * 4.45,
      pct: Math.round((metrics.kombuchaQty / totalStockSafe) * 100),
      fill: 'liquid-sage-x',
    },
    {
      label: 'Shots',
      value: metrics.shotsQty,
      unitPrice: 3.95,
      price: '€3,95/un.',
      totalValue: metrics.shotsQty * 3.95,
      pct: Math.round((metrics.shotsQty / totalStockSafe) * 100),
      fill: 'liquid-amber-x',
    },
  ];
  const totalInventoryValue = categoryLiquidKpis.reduce((sum, c) => sum + c.totalValue, 0);

  const maxSecondary = Math.max(
    1,
    metrics.expiringSoonQty,
    metrics.expiredQty,
    metrics.atRiskWasteQty,
    metrics.lentOutPendingQty,
    metrics.borrowedPendingQty
  );

  const secondaryKpis = [
    {
      label: 'Próximos Validade',
      value: metrics.expiringSoonQty,
      sub: 'Prioridade FEFO',
      tone: metrics.expiringSoonQty > 0 ? ('orange' as const) : ('neutral' as const),
      fill: metrics.expiringSoonQty > 0 ? 'liquid-amber-x' : 'liquid-forest-x',
    },
    {
      label: 'Produtos Vencidos',
      value: metrics.expiredQty,
      sub: 'Excluídos da venda',
      tone: metrics.expiredQty > 0 ? ('red' as const) : ('neutral' as const),
      fill: metrics.expiredQty > 0 ? 'liquid-red-x' : 'liquid-forest-x',
    },
    {
      label: 'Desperdício do Mês',
      value: waste.currentMonthUnits,
      sub:
        waste.currentMonthValue !== null
          ? `€${waste.currentMonthValue.toFixed(2).replace('.', ',')}${waste.momDeltaPct !== null ? ` · ${waste.momDeltaPct > 0 ? '+' : ''}${String(waste.momDeltaPct).replace('.', ',')}%` : ''}`
          : waste.momDeltaPct !== null
            ? `${waste.momDeltaPct > 0 ? '+' : ''}${String(waste.momDeltaPct).replace('.', ',')}% vs mês ant.`
            : 'Custo não informado',
      tone:
        waste.pendingExpiredUnits > 0
          ? ('red' as const)
          : waste.currentMonthUnits > 0
            ? ('orange' as const)
            : ('neutral' as const),
      fill:
        waste.pendingExpiredUnits > 0
          ? 'liquid-red-x'
          : waste.currentMonthUnits > 0
            ? 'liquid-amber-x'
            : 'liquid-forest-x',
    },
    {
      label: 'Percentual Desperdício',
      value: `${String(waste.wastePctOfEntries).replace('.', ',')}%`,
      sub: `${waste.expiredUnits} un. totais perdidas`,
      tone: waste.wastePctOfEntries >= 10 ? ('red' as const) : ('neutral' as const),
      fill: waste.wastePctOfEntries >= 10 ? 'liquid-red-x' : 'liquid-sage-x',
    },
    {
      label: 'Emprestados (Enviados)',
      value: metrics.lentOutPendingQty,
      sub: 'Aguardam devolução',
      tone: 'neutral' as const,
      fill: 'liquid-forest-x',
    },
    {
      label: 'Recebidos (Empréstimo)',
      value: metrics.borrowedPendingQty,
      sub: 'Devemos devolver',
      tone: 'neutral' as const,
      fill: 'liquid-sage-x',
    },
  ];

  const wasteTotal = Math.max(
    1,
    waste.expiredUnits + waste.atRiskUnits + waste.transferredBeforeExpiryUnits
  );
  const expiredPct = Math.round((waste.expiredUnits / wasteTotal) * 100);
  const riskPct = Math.round((waste.atRiskUnits / wasteTotal) * 100);
  const savedPct = Math.max(0, 100 - expiredPct - riskPct);
  const hasWasteComposition =
    waste.expiredUnits + waste.atRiskUnits + waste.transferredBeforeExpiryUnits > 0;

  return (
    <div className="space-y-6">
      {/* Full-Width Focal Hero: 10-Day Flow Chart with Calm Bottle-Surface Wave */}
      <section aria-label="Fluxo principal de 10 dias">
        <div className="animate-enter hero-grain-surface min-w-0 rounded-2xl border border-[#E2DFD5] p-5 shadow-[0_8px_24px_-20px_rgba(26,36,30,0.14)] lg:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[#E2DFD5]/80 pb-4">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#1E4D3B]">
                <Activity className="h-3.5 w-3.5" />
                <span>Pulso Operacional · {storeName}</span>
              </div>
              <h2 className="mt-1 font-display text-lg font-bold tracking-[-0.02em] text-[#1A241E] lg:text-xl">
                Entradas, Saídas e Vendas Diárias (10 dias)
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('targets')}
              className="pressable inline-flex items-center gap-1.5 rounded-lg border border-[#C7DCD1] bg-[#EAF2EE] px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#DCEAE2] whitespace-nowrap"
            >
              <span>Ver Metas</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <FlowsComparisonChart data={metrics.dailyFlows} variant="hero" />
        </div>
      </section>

      {/* General Overview KPI Boxes below the main chart: Row 1 (Total + 3 Categories) & Row 2 (Health + Loans) */}
      <section aria-label="Informações gerais e indicadores de estoque" className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div
            className="animate-enter forest-liquid-card flex flex-col justify-between rounded-2xl p-5 text-white shadow-[0_12px_26px_-18px_rgba(22,59,45,0.42)]"
            style={{ animationDelay: '60ms' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-white/80">Total Disponível</span>
              <span className="tabular-nums text-[11px] font-semibold text-white/85">
                {healthyPct}% regular
              </span>
            </div>

            <div className="my-3 flex items-baseline gap-2">
              <span className="tabular-display text-4xl font-bold leading-none text-white">
                {metrics.totalAvailable}
              </span>
              <span className="text-xs font-medium text-white/75">un. válidas</span>
            </div>

            <div className="space-y-1.5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/18">
                <div
                  className="liquid-bar-x liquid-light-x h-full rounded-full"
                  style={{ width: `${Math.max(healthyPct > 0 ? 6 : 0, healthyPct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-white/75">
                <span>Total venda: {formatEuro(totalInventoryValue)}</span>
                <span>{metrics.expiringSoonQty} FEFO</span>
              </div>
            </div>
          </div>

          {categoryLiquidKpis.map((cat, idx) => (
            <div
              key={cat.label}
              className="animate-enter card-interactive flex flex-col justify-between rounded-2xl border border-[#E2DFD5] bg-white p-5"
              style={{ animationDelay: `${100 + idx * 45}ms` }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-medium text-[#5B665F]">{cat.label}</span>
                  <div className="tabular-display mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold text-[#1A241E]">{cat.value}</span>
                    <span className="text-xs font-medium text-[#5B665F]">un. ({cat.pct}%)</span>
                  </div>
                </div>
                <Package className="h-4 w-4 shrink-0 text-[#5B665F]" />
              </div>

              <div className="mt-4 space-y-1.5">
                <div className="liquid-track h-2 w-full overflow-hidden rounded-full">
                  {cat.value > 0 ? (
                    <div
                      className={`liquid-bar-x liquid-bar-x-slow h-full rounded-full ${cat.fill}`}
                      style={{
                        width: `${Math.max(6, cat.pct)}%`,
                        animationDelay: `${150 + idx * 65}ms`,
                      }}
                    />
                  ) : null}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#5B665F]">
                  <span>{cat.price}</span>
                  <span className="font-mono-num font-semibold text-[#1A241E]">
                    {formatEuro(cat.totalValue)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {secondaryKpis.map((kpi, idx) => {
            const cardTone =
              kpi.tone === 'red'
                ? 'border-[#FECACA] bg-white'
                : kpi.tone === 'orange'
                  ? 'border-[#FED7AA] bg-white'
                  : 'border-[#E2DFD5] bg-white';
            const valueColor =
              kpi.tone === 'red'
                ? 'text-[#C53030]'
                : kpi.tone === 'orange'
                  ? 'text-[#B45309]'
                  : 'text-[#1A241E]';
            const numericVal = typeof kpi.value === 'number' ? kpi.value : parseFloat(String(kpi.value)) || 0;
            const barPct = numericVal > 0 ? Math.max(8, Math.min(100, Math.round((numericVal / maxSecondary) * 100))) : 0;
            return (
              <div
                key={kpi.label}
                className={`animate-enter card-interactive flex flex-col justify-between rounded-xl border p-4 ${cardTone}`}
                style={{ animationDelay: `${180 + idx * 35}ms` }}
              >
                <div>
                  <div className="text-xs font-medium text-[#5B665F]">{kpi.label}</div>
                  <div className={`tabular-display mt-1.5 text-2xl font-bold ${valueColor}`}>
                    {kpi.value}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#5B665F]">{kpi.sub}</div>
                </div>
                <div className="liquid-track mt-3 h-1.5 w-full overflow-hidden rounded-full">
                  {barPct > 0 ? (
                    <div
                      className={`liquid-bar-x liquid-bar-x-slow h-full rounded-full ${kpi.fill}`}
                      style={{
                        width: `${barPct}%`,
                        animationDelay: `${220 + idx * 55}ms`,
                      }}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Calm Hairline Alerts + Balanced Waste Control Card */}
      <section className="grid items-stretch gap-6 lg:grid-cols-[1.32fr_0.68fr]">
        <div className="min-w-0 rounded-2xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[#E2DFD5] pb-3.5">
            <div>
              <h2 className="font-display text-base font-bold text-[#1A241E]">
                Alertas Operacionais e Validades
              </h2>
              <p className="text-xs text-[#5B665F]">
                Atualizados automaticamente a partir das movimentações reais
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('targets')}
              className="pressable inline-flex items-center gap-1 text-xs font-semibold text-[#1E4D3B] hover:underline whitespace-nowrap"
            >
              <span>Ver Metas</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="divide-y divide-[#E2DFD5]">
            {alerts.slice(0, 6).map((alert) => {
              const st = severityStyles[alert.severity];
              const Icon = st.icon;
              return (
                <div
                  key={alert.id}
                  className="flex flex-col justify-between gap-2.5 py-3.5 first:pt-1.5 last:pb-1 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${st.text}`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{st.label}</span>
                      </span>
                      <span className="text-[#E2DFD5]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-sm font-semibold text-[#1A241E]">{alert.title}</span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#5B665F]">{alert.detail}</p>
                  </div>
                  {alert.actionHint ? (
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate(
                          alert.id.startsWith('transfer') || alert.id.startsWith('loans')
                            ? 'loans'
                            : alert.id.startsWith('empty')
                              ? 'entries'
                              : 'outputs'
                        )
                      }
                      className="pressable shrink-0 self-start rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] px-3 py-1.5 text-xs font-semibold text-[#1A241E] hover:border-[#C7DCD1] hover:bg-[#EAF2EE] hover:text-[#1E4D3B] sm:self-center whitespace-nowrap"
                    >
                      {alert.actionHint}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Balanced Waste & Inter-Store Prevention Summary */}
        <div className="flex flex-col space-y-5 self-start rounded-2xl border border-[#E2DFD5] bg-white p-5 lg:sticky lg:top-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E2DFD5] pb-3.5">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#1E4D3B]" />
                <h2 className="font-display text-base font-bold text-[#1A241E]">
                  Desperdício do Mês
                </h2>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                  waste.pendingExpiredUnits > 0
                    ? 'text-[#C53030]'
                    : metrics.expiringSoonQty > 0
                      ? 'text-[#B45309]'
                      : 'text-[#15803D]'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    waste.pendingExpiredUnits > 0
                      ? 'bg-[#C53030]'
                      : metrics.expiringSoonQty > 0
                        ? 'bg-[#D97706]'
                        : 'bg-[#15803D]'
                  }`}
                />
                {waste.pendingExpiredUnits > 0
                  ? 'Baixas pendentes'
                  : metrics.expiringSoonQty > 0
                    ? 'A vencer em breve'
                    : 'Sem pendências'}
              </span>
            </div>

            <div className="divide-y divide-[#E2DFD5] text-sm">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Unidades perdidas no mês</span>
                <span className="tabular-nums font-semibold text-[#C53030]">
                  {waste.currentMonthUnits} un.
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Valor estimado (custo)</span>
                <span className="tabular-nums font-semibold text-[#1A241E]">
                  {waste.currentMonthValue !== null
                    ? `€${waste.currentMonthValue.toFixed(2).replace('.', ',')}`
                    : 'Custo não informado'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Variação vs mês anterior</span>
                <span className="tabular-nums font-semibold text-[#1A241E]">
                  {waste.momDeltaPct !== null
                    ? `${waste.momDeltaPct > 0 ? '+' : ''}${String(waste.momDeltaPct).replace('.', ',')}%`
                    : 'Sem base comparável'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Baixas automáticas acumuladas</span>
                <span className="tabular-nums font-semibold text-[#1A241E]">
                  {waste.writtenOffUnits} un.
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Transferidos antes de vencer</span>
                <span className="tabular-nums font-semibold text-[#15803D]">
                  {waste.transferredBeforeExpiryUnits} un.
                </span>
              </div>
            </div>

            {/* Liquid Composition Bar */}
            {hasWasteComposition ? (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#5B665F]">
                  <span>Distribuição de prevenção</span>
                  <span className="tabular-nums">{waste.transferredBeforeExpiryUnits} salvas</span>
                </div>
                <div className="liquid-track flex h-3 w-full overflow-hidden rounded-full">
                  {waste.expiredUnits > 0 ? (
                    <div
                      className="liquid-bar-x liquid-red-x h-full"
                      style={{ width: `${expiredPct}%` }}
                      title={`Vencidas: ${waste.expiredUnits} un.`}
                    />
                  ) : null}
                  {waste.atRiskUnits > 0 ? (
                    <div
                      className="liquid-bar-x liquid-amber-x h-full"
                      style={{ width: `${riskPct}%`, animationDelay: '90ms' }}
                      title={`Em risco: ${waste.atRiskUnits} un.`}
                    />
                  ) : null}
                  {waste.transferredBeforeExpiryUnits > 0 ? (
                    <div
                      className="liquid-bar-x liquid-sage-x h-full"
                      style={{ width: `${savedPct}%`, animationDelay: '180ms' }}
                      title={`Transferidas antes de vencer: ${waste.transferredBeforeExpiryUnits} un.`}
                    />
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-[#5B665F]">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[#C53030]" /> Vencidas
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[#D97706]" /> Em risco
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[#15803D]" /> Transferidas
                  </span>
                </div>
              </div>
            ) : null}

            {/* Top Expired Lots Preview */}
            {waste.expiredLots.length > 0 ? (
              <div className="space-y-2 border-t border-[#E2DFD5] pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5B665F]">
                  Lotes para retirada imediata
                </div>
                {waste.expiredLots.slice(0, 2).map((lot) => (
                  <div
                    key={lot.lotId}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-[#1A241E]">{lot.flavorName}</span>
                      <span className="font-mono-num ml-1.5 text-[11px] text-[#5B665F]">
                        {lot.lotId}
                      </span>
                    </div>
                    <span className="tabular-nums shrink-0 font-semibold text-[#C53030]">
                      {lot.qtyExpired} un.
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="pressable flex-1 rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] px-3 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4] whitespace-nowrap"
            >
              Relatório de Perdas
            </button>
            <button
              type="button"
              onClick={() => onNavigate('outputs')}
              className="pressable flex-1 rounded-lg bg-[#1E4D3B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
            >
              Transferir Lote
            </button>
          </div>
        </div>
      </section>

      {/* Visual Charts Row: Expiry Buckets, Turnover, Flavor Distribution */}
      <section className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-2xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#1A241E]">
              Estoque por Data de Validade
            </h2>
            <AlertTriangle className="h-4 w-4 text-[#5B665F]" />
          </div>
          <HorizontalBarChart
            items={metrics.expiryBuckets.map((b) => ({
              label: b.label,
              value: b.qty,
              tone: b.severity,
            }))}
          />
        </div>

        <div className="rounded-2xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#1A241E]">
              Rotatividade (Últimos 14 dias)
            </h2>
            <TrendingUp className="h-4 w-4 text-[#5B665F]" />
          </div>
          <HorizontalBarChart
            items={metrics.turnover.slice(0, 6).map((t) => ({
              label: t.name,
              sub: `${String(t.turnoverRate).replace('.', ',')}% giro`,
              value: t.soldPeriod,
              tone: t.soldPeriod > 0 ? 'green' : 'yellow',
            }))}
            emptyLabel="Ainda sem histórico de vendas."
          />
        </div>

        <div className="rounded-2xl border border-[#E2DFD5] bg-white p-5 md:col-span-2 lg:col-span-1">
          <h2 className="mb-4 font-display text-sm font-bold text-[#1A241E]">
            Distribuição por Sabor
          </h2>
          <HorizontalBarChart
            items={metrics.byFlavor.map((f) => ({
              label: f.name,
              sub: f.categoryName,
              value: f.qty,
              tone: f.qty === 0 ? 'red' : 'forest',
            }))}
          />
        </div>
      </section>
    </div>
  );
}
