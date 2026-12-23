import React from 'react';
import {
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
  metrics,
  alerts,
  waste,
  onNavigate,
}: {
  metrics: DashboardMetrics;
  alerts: AlertItem[];
  waste: WasteMetrics;
  onNavigate: (tab: NavSectionId) => void;
}) {
  const severityStyles: Record<
    AlertSeverity,
    { bg: string; border: string; label: string; badgeBg: string; text: string }
  > = {
    red: {
      bg: 'bg-[#FEF2F2]',
      border: 'border-[#FECACA]',
      label: 'Crítico',
      badgeBg: 'bg-[#C53030] text-white',
      text: 'text-[#991B1B]',
    },
    orange: {
      bg: 'bg-[#FFF7ED]',
      border: 'border-[#FED7AA]',
      label: 'Urgente',
      badgeBg: 'bg-[#D97706] text-white',
      text: 'text-[#9A3412]',
    },
    yellow: {
      bg: 'bg-[#FEFCE8]',
      border: 'border-[#FEF08A]',
      label: 'Atenção',
      badgeBg: 'bg-[#CA8A04] text-white',
      text: 'text-[#854D0E]',
    },
    green: {
      bg: 'bg-[#F0FDF4]',
      border: 'border-[#BBF7D0]',
      label: 'Normal',
      badgeBg: 'bg-[#15803D] text-white',
      text: 'text-[#166534]',
    },
  };

  const kpis = [
    { label: 'Total Disponível', value: metrics.totalAvailable, sub: 'Unidades válidas', tone: 'forest' },
    { label: 'Cold Pressed', value: metrics.coldPressedQty, sub: 'Em estoque válido', tone: 'neutral' },
    { label: 'Kombucha', value: metrics.kombuchaQty, sub: 'Em estoque válido', tone: 'neutral' },
    { label: 'Shots', value: metrics.shotsQty, sub: 'Em estoque válido', tone: 'neutral' },
    {
      label: 'Próximos Validade',
      value: metrics.expiringSoonQty,
      sub: 'Prioridade FEFO',
      tone: metrics.expiringSoonQty > 0 ? 'orange' : 'neutral',
    },
    {
      label: 'Produtos Vencidos',
      value: metrics.expiredQty,
      sub: 'Excluídos da venda',
      tone: metrics.expiredQty > 0 ? 'red' : 'neutral',
    },
    {
      label: 'Emprestados (Enviados)',
      value: metrics.lentOutPendingQty,
      sub: 'Aguardam devolução',
      tone: 'neutral',
    },
    {
      label: 'Recebidos (Empréstimo)',
      value: metrics.borrowedPendingQty,
      sub: 'Devemos devolver',
      tone: 'neutral',
    },
    {
      label: 'Risco de Desperdício',
      value: metrics.atRiskWasteQty,
      sub: 'Acima da capacidade',
      tone: metrics.atRiskWasteQty > 0 ? 'red' : 'neutral',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top KPI Grid (9 requested indicators) */}
      <section aria-label="Indicadores principais de estoque">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {kpis.map((kpi) => {
            const cardTone =
              kpi.tone === 'forest'
                ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white'
                : kpi.tone === 'red'
                  ? 'border-[#FECACA] bg-white text-[#1A241E]'
                  : kpi.tone === 'orange'
                    ? 'border-[#FED7AA] bg-white text-[#1A241E]'
                    : 'border-[#E2DFD5] bg-white text-[#1A241E]';
            const valueColor =
              kpi.tone === 'forest'
                ? 'text-white'
                : kpi.tone === 'red'
                  ? 'text-[#C53030]'
                  : kpi.tone === 'orange'
                    ? 'text-[#D97706]'
                    : 'text-[#1A241E]';
            return (
              <div
                key={kpi.label}
                className={`rounded-xl border p-4 ${cardTone}`}
              >
                <div
                  className={`text-xs font-medium ${
                    kpi.tone === 'forest' ? 'text-white/80' : 'text-[#5B665F]'
                  }`}
                >
                  {kpi.label}
                </div>
                <div className={`font-mono-num mt-1.5 text-2xl font-semibold ${valueColor}`}>
                  {kpi.value}
                </div>
                <div
                  className={`mt-1 text-[11px] ${
                    kpi.tone === 'forest' ? 'text-white/75' : 'text-[#5B665F]'
                  }`}
                >
                  {kpi.sub}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Priority Alerts + Waste & Transfer Quick Box */}
      <section className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <div className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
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
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E4D3B] hover:underline whitespace-nowrap"
            >
              <span>Ver Metas</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2.5">
            {alerts.slice(0, 6).map((alert) => {
              const st = severityStyles[alert.severity];
              return (
                <div
                  key={alert.id}
                  className={`flex flex-col justify-between gap-2 rounded-lg border p-3 sm:flex-row sm:items-center ${st.bg} ${st.border}`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${st.badgeBg}`}
                      >
                        {st.label}
                      </span>
                      <span className={`text-sm font-semibold ${st.text}`}>{alert.title}</span>
                    </div>
                    <p className="text-xs text-[#1A241E]/85">{alert.detail}</p>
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
                      className="shrink-0 self-start rounded-md border border-[#1A241E]/15 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1A241E] hover:bg-[#F6F5F0] sm:self-center whitespace-nowrap"
                    >
                      {alert.actionHint}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Waste & Inter-Store Prevention Summary */}
        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#1E4D3B]" />
              <h2 className="font-display text-base font-bold text-[#1A241E]">
                Controlo de Desperdício
              </h2>
            </div>

            <div className="divide-y divide-[#E2DFD5] text-sm">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Unidades vencidas em loja</span>
                <span className="font-mono-num font-semibold text-[#C53030]">
                  {waste.expiredUnits} un.
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Valor estimado desperdiçado</span>
                <span className="font-mono-num font-semibold text-[#1A241E]">
                  {waste.expiredValue !== null ? `€${waste.expiredValue.toFixed(2)}` : 'Sem custo'}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Transferidos antes de vencer</span>
                <span className="font-mono-num font-semibold text-[#15803D]">
                  {waste.transferredBeforeExpiryUnits} un.
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#5B665F]">Excedente em risco imediato</span>
                <span className="font-mono-num font-semibold text-[#D97706]">
                  {waste.atRiskUnits} un.
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('entries')}
              className="flex-1 rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] px-3 py-2 text-xs font-semibold text-[#1A241E] hover:bg-[#EFECE4] whitespace-nowrap"
            >
              + Novo Lote
            </button>
            <button
              type="button"
              onClick={() => onNavigate('outputs')}
              className="flex-1 rounded-lg bg-[#1E4D3B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
            >
              Transferir Lote
            </button>
          </div>
        </div>
      </section>

      {/* Visual Charts Row 1: Category, Expiry Buckets, Flavor */}
      <section className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#1A241E]">
              Estoque por Categoria
            </h2>
            <Package className="h-4 w-4 text-[#5B665F]" />
          </div>
          <HorizontalBarChart
            items={metrics.byCategory.map((c) => ({
              label: c.name,
              value: c.qty,
              tone: 'forest',
            }))}
          />
        </div>

        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5">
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

        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5 md:col-span-2 lg:col-span-1">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#1A241E]">
              Rotatividade (Últimos 14 dias)
            </h2>
            <TrendingUp className="h-4 w-4 text-[#5B665F]" />
          </div>
          <HorizontalBarChart
            items={metrics.turnover.slice(0, 6).map((t) => ({
              label: t.name,
              sub: `${t.turnoverRate}% giro`,
              value: t.soldPeriod,
              tone: t.soldPeriod > 0 ? 'green' : 'yellow',
            }))}
            emptyLabel="Ainda sem histórico de vendas."
          />
        </div>
      </section>

      {/* Visual Charts Row 2: Flavor Distribution + Inflows/Outflows & Daily Sales */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5">
          <h2 className="mb-4 font-display text-sm font-bold text-[#1A241E]">
            Distribuição por Sabor (Unidades Válidas)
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

        <div className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#1A241E]">
              Entradas, Saídas e Vendas Diárias (10 dias)
            </h2>
            <CheckCircle2 className="h-4 w-4 text-[#1E4D3B]" />
          </div>
          <FlowsComparisonChart data={metrics.dailyFlows} />
        </div>
      </section>
    </div>
  );
}
