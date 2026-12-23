import React, { useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Sun, Moon } from 'lucide-react';
import { TargetContributionGrid } from '../components/Charts';
import { buildTargetCalendar } from '../domain/targets';
import type {
  AppSettings,
  CalendarDaySummary,
  DailySalesLog,
  NavSectionId,
  ProductCategory,
  ProductFlavor,
  ProductTargetDetail,
} from '../domain/types';

export function TargetsView({
  categories,
  flavors,
  salesLogs,
  targets,
  settings,
  refDate,
  onNavigate,
}: {
  categories: ProductCategory[];
  flavors: ProductFlavor[];
  salesLogs: DailySalesLog[];
  targets: ProductTargetDetail[];
  settings: AppSettings;
  refDate: string;
  onNavigate: (tab: NavSectionId) => void;
}) {
  const [periodMode, setPeriodMode] = useState<'week' | 'month' | 'year'>('month');
  const daysCount = periodMode === 'week' ? 7 : periodMode === 'month' ? 28 : 140;

  const calendarDays = useMemo(
    () =>
      buildTargetCalendar({
        refDate,
        daysCount,
        categories,
        flavors,
        salesLogs,
        currentTargets: targets,
        settings,
      }),
    [refDate, daysCount, categories, flavors, salesLogs, targets, settings]
  );

  const [selectedDate, setSelectedDate] = useState<string>(refDate);
  const selectedDay: CalendarDaySummary =
    calendarDays.find((d) => d.date === selectedDate) || calendarDays[calendarDays.length - 1];

  const totalTargetToday = targets.reduce((s, t) => s + t.dailyTarget, 0);
  const totalDayTarget = targets.reduce((s, t) => s + t.dayShiftTarget, 0);
  const totalNightTarget = targets.reduce((s, t) => s + t.nightShiftTarget, 0);
  const totalSoldToday = targets.reduce((s, t) => s + t.soldToday, 0);
  const todayMet = totalTargetToday > 0 && totalSoldToday >= totalTargetToday;
  const transferAlerts = targets.filter((t) => t.transferRecommended);

  return (
    <div className="space-y-6">
      {/* Top Summary & Shift Split */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#1E4D3B] bg-[#1E4D3B] p-4 text-white">
          <div className="text-xs text-white/80">Meta Global de Hoje ({refDate})</div>
          <div className="font-mono-num mt-1 text-2xl font-semibold">{totalTargetToday} un.</div>
          <div className="mt-1 text-xs text-white/80">
            Vendidas hoje: <span className="font-mono-num font-semibold">{totalSoldToday} un.</span>
          </div>
        </div>

        <div className="rounded-xl border border-[#E2DFD5] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#5B665F]">
            <span>Turno Diurno ({settings.shiftSplitDayPct}%)</span>
            <Sun className="h-4 w-4 text-[#D97706]" />
          </div>
          <div className="font-mono-num mt-1 text-2xl font-semibold text-[#1A241E]">
            {totalDayTarget} un.
          </div>
          <div className="mt-1 text-xs text-[#5B665F]">Maior fluxo esperado de clientes</div>
        </div>

        <div className="rounded-xl border border-[#E2DFD5] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#5B665F]">
            <span>Turno Noturno ({settings.shiftSplitNightPct}%)</span>
            <Moon className="h-4 w-4 text-[#5B665F]" />
          </div>
          <div className="font-mono-num mt-1 text-2xl font-semibold text-[#1A241E]">
            {totalNightTarget} un.
          </div>
          <div className="mt-1 text-xs text-[#5B665F]">Proporção ajustável em Configurações</div>
        </div>

        <div
          className={`rounded-xl border p-4 ${
            todayMet
              ? 'border-[#BBF7D0] bg-[#F0FDF4]'
              : 'border-[#E2DFD5] bg-white'
          }`}
        >
          <div className="text-xs font-medium text-[#5B665F]">Estado da Meta Hoje</div>
          <div className="mt-1.5 flex items-center gap-2">
            {todayMet ? (
              <>
                <CheckCircle2 className="h-5 w-5 text-[#15803D]" />
                <span className="font-display text-base font-bold text-[#15803D]">
                  Meta Cumprida
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="h-5 w-5 text-[#D97706]" />
                <span className="font-display text-base font-bold text-[#1A241E]">
                  Faltam {Math.max(0, totalTargetToday - totalSoldToday)} un.
                </span>
              </>
            )}
          </div>
          <div className="mt-1 text-xs text-[#5B665F]">
            {todayMet
              ? 'Excelente ritmo! Metas seguintes ajustadas ao estoque restante.'
              : 'Unidades não vendidas são reincorporadas no cálculo seguinte.'}
          </div>
        </div>
      </section>

      {/* Critical Mathematical Transfer Alerts */}
      {transferAlerts.length > 0 ? (
        <section className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#C53030] px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                  Alerta Crítico · Transferência Sugerida
                </span>
                <span className="text-sm font-bold text-[#991B1B]">
                  {transferAlerts.length} produto(s) acima da capacidade diária de venda
                </span>
              </div>
              <ul className="space-y-1 text-xs text-[#7F1D1D]">
                {transferAlerts.map((t) => (
                  <li key={t.flavorId}>
                    <strong>
                      {t.categoryName} · {t.flavorName}:
                    </strong>{' '}
                    {t.transferReason}
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('outputs')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#C53030] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] whitespace-nowrap"
            >
              <span>Avaliar Transferência</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      ) : null}

      {/* GitHub-Style Contribution Heatmap + Selected Day Inspector */}
      <section className="grid gap-6 lg:grid-cols-[1.3fr_0.7fr]">
        <div className="min-w-0 rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#1A241E]">
                Histórico Visual de Metas
              </h2>
              <p className="text-xs text-[#5B665F]">
                Clique num quadrado para consultar o detalhe por turno
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-[#E2DFD5] bg-[#F6F5F0] p-0.5">
              {(
                [
                  ['week', 'Semana'],
                  ['month', 'Mês'],
                  ['year', 'Ano'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPeriodMode(id)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    periodMode === id
                      ? 'bg-white text-[#1E4D3B] shadow-xs'
                      : 'text-[#5B665F] hover:text-[#1A241E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <TargetContributionGrid
            days={calendarDays}
            selectedDate={selectedDay?.date || null}
            onSelectDate={(d) => setSelectedDate(d.date)}
            mode={periodMode}
          />

          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#5B665F]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#15803D]" /> Meta cumprida
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#D97706]" /> Parcial / Risco
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#C53030]" /> Não cumprida
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs border border-[#DCD9CE] bg-[#ECEAE2]" /> Sem registo
            </span>
          </div>
        </div>

        {/* Selected Day Details */}
        <div className="rounded-xl border border-[#E2DFD5] bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-xs text-[#5B665F]">Detalhe do Dia</div>
              <h3 className="font-mono-num text-lg font-bold text-[#1A241E]">
                {selectedDay.date}
              </h3>
            </div>
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                selectedDay.status === 'green'
                  ? 'bg-[#F0FDF4] text-[#15803D]'
                  : selectedDay.status === 'orange'
                    ? 'bg-[#FFF7ED] text-[#D97706]'
                    : selectedDay.status === 'red'
                      ? 'bg-[#FEF2F2] text-[#C53030]'
                      : 'bg-[#EFECE4] text-[#5B665F]'
              }`}
            >
              {selectedDay.status === 'green'
                ? 'Cumprida'
                : selectedDay.status === 'orange'
                  ? 'Parcial'
                  : selectedDay.status === 'red'
                    ? 'Não cumprida'
                    : 'Sem registo'}
            </span>
          </div>

          <div className="divide-y divide-[#E2DFD5] text-sm">
            <div className="flex justify-between py-2">
              <span className="text-[#5B665F]">Meta prevista</span>
              <span className="font-mono-num font-semibold">{selectedDay.targetQty} un.</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#5B665F]">Quantidade vendida</span>
              <span className="font-mono-num font-semibold">{selectedDay.soldQty} un.</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#5B665F]">Cumprimento</span>
              <span className="font-mono-num font-semibold">{selectedDay.pct}%</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#5B665F]">Turno Diurno</span>
              <span className="font-mono-num">
                {selectedDay.dayShiftSold} / {selectedDay.dayShiftTarget} un.
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#5B665F]">Turno Noturno</span>
              <span className="font-mono-num">
                {selectedDay.nightShiftSold} / {selectedDay.nightShiftTarget} un.
              </span>
            </div>
          </div>

          {selectedDay.products.length > 0 ? (
            <div className="mt-4 space-y-1.5 border-t border-[#E2DFD5] pt-3">
              <div className="text-xs font-semibold text-[#5B665F]">Produtos registados</div>
              {selectedDay.products.map((p) => (
                <div key={p.flavorId} className="flex justify-between text-xs">
                  <span className="text-[#1A241E]">
                    {p.categoryName} · {p.flavorName}
                  </span>
                  <span className="font-mono-num font-medium">
                    {p.soldQty} / {p.targetQty}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-xs text-[#5B665F]">
              Sem vendas lançadas para esta data.
            </p>
          )}
        </div>
      </section>

      {/* Per-Product & Per-Lot Smart Targets Table */}
      <section className="rounded-xl border border-[#E2DFD5] bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#1A241E]">
              Metas Calculadas por Produto e Lote (FEFO)
            </h2>
            <p className="text-xs text-[#5B665F]">
              Baseado no estoque válido não vencido, dias restantes até validade e saldo de dias anteriores
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('outputs')}
            className="rounded-lg bg-[#1E4D3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163B2D] whitespace-nowrap"
          >
            Lançar Vendas de Hoje
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2DFD5] text-xs font-semibold text-[#5B665F]">
                <th className="py-2.5 pr-3">Produto</th>
                <th className="px-3 py-2.5 text-right">Estoque Válido</th>
                <th className="px-3 py-2.5">Próx. Validade</th>
                <th className="px-3 py-2.5 text-right">Meta Hoje</th>
                <th className="px-3 py-2.5 text-right">Diurno ({settings.shiftSplitDayPct}%)</th>
                <th className="px-3 py-2.5 text-right">Noturno ({settings.shiftSplitNightPct}%)</th>
                <th className="px-3 py-2.5 text-right">Vendido Hoje</th>
                <th className="pl-3 py-2.5">Estado / Lotes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DFD5]">
              {targets.map((t) => {
                const met = t.dailyTarget > 0 && t.soldToday >= t.dailyTarget;
                return (
                  <tr key={t.flavorId} className="hover:bg-[#F6F5F0]/60">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#1A241E]">{t.flavorName}</div>
                      <div className="text-xs text-[#5B665F]">{t.categoryName}</div>
                    </td>
                    <td className="font-mono-num px-3 py-3 text-right">
                      {t.availableQty} un.
                      {t.expiredQty > 0 ? (
                        <div className="text-[11px] text-[#C53030]">
                          +{t.expiredQty} vencidas
                        </div>
                      ) : null}
                    </td>
                    <td className="font-mono-num px-3 py-3 text-xs">
                      {t.earliestExpiry ? (
                        <span>
                          {t.earliestExpiry}{' '}
                          <span className="text-[#5B665F]">({t.daysToEarliestExpiry}d)</span>
                        </span>
                      ) : (
                        <span className="text-[#5B665F]">—</span>
                      )}
                    </td>
                    <td className="font-mono-num px-3 py-3 text-right font-semibold text-[#1E4D3B]">
                      {t.dailyTarget} un.
                    </td>
                    <td className="font-mono-num px-3 py-3 text-right">{t.dayShiftTarget}</td>
                    <td className="font-mono-num px-3 py-3 text-right">{t.nightShiftTarget}</td>
                    <td className="font-mono-num px-3 py-3 text-right font-semibold">
                      {t.soldToday}
                    </td>
                    <td className="pl-3 py-3 text-xs">
                      {t.transferRecommended ? (
                        <span className="inline-block rounded bg-[#FEF2F2] px-2 py-0.5 font-semibold text-[#C53030]">
                          Excede capacidade ({t.dailyCapacity}/d) · Transferir
                        </span>
                      ) : t.availableQty === 0 ? (
                        <span className="text-[#5B665F]">Sem estoque válido</span>
                      ) : met ? (
                        <span className="inline-block rounded bg-[#F0FDF4] px-2 py-0.5 font-semibold text-[#15803D]">
                          Meta cumprida
                        </span>
                      ) : (
                        <span className="text-[#5B665F]">
                          {t.lotBreakdown
                            .slice(0, 2)
                            .map((b) => `${b.lotId}: ${b.qtyRemaining}un/${b.daysLeft}d`)
                            .join(' · ')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
