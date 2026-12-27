import React, { useMemo, useState } from 'react';
import type { AlertSeverity, CalendarDaySummary } from '../domain/types';
import { SegmentedTabs } from './Motion';

export function HorizontalBarChart({
  items,
  emptyLabel = 'Sem dados disponíveis',
}: {
  items: Array<{ label: string; sub?: string; value: number; tone?: AlertSeverity | 'forest' }>;
  emptyLabel?: string;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) {
    return <p className="py-6 text-sm text-[#5B665F]">{emptyLabel}</p>;
  }

  const barClasses: Record<string, string> = {
    forest: 'liquid-forest-x',
    green: 'liquid-sage-x',
    yellow: 'liquid-yellow-x',
    orange: 'liquid-amber-x',
    red: 'liquid-red-x',
  };

  return (
    <div className="space-y-3.5">
      {items.map((item, idx) => {
        const ratio = item.value > 0 ? Math.max(0.05, item.value / maxVal) : 0;
        const fillClass = barClasses[item.tone || 'forest'] || 'liquid-forest-x';
        return (
          <div key={`${item.label}_${idx}`} className="group space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <div className="min-w-0 truncate font-medium text-[#1A241E] transition-colors group-hover:text-[#1E4D3B]">
                {item.label}
                {item.sub ? (
                  <span className="ml-2 text-xs font-normal text-[#5B665F]">· {item.sub}</span>
                ) : null}
              </div>
              <span className="tabular-nums shrink-0 text-xs font-semibold text-[#1A241E]">
                {item.value} un.
              </span>
            </div>
            <div className="liquid-track h-2.5 w-full overflow-hidden rounded-full">
              {ratio > 0 ? (
                <div
                  className={`liquid-bar-x liquid-bar-x-slow h-full rounded-full ${fillClass}`}
                  style={{
                    width: `${Math.round(ratio * 100)}%`,
                    animationDelay: `${Math.min(idx * 65, 390)}ms`,
                  }}
                />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

type FlowFilterMode = 'all' | 'inflows' | 'outflows' | 'sales';

export function FlowsComparisonChart({
  data,
  variant = 'standard',
}: {
  data: Array<{ date: string; inflows: number; outflows: number; sales: number }>;
  variant?: 'standard' | 'hero';
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [mode, setMode] = useState<FlowFilterMode>('all');

  const totals = useMemo(
    () => ({
      inflows: data.reduce((s, d) => s + d.inflows, 0),
      outflows: data.reduce((s, d) => s + d.outflows, 0),
      sales: data.reduce((s, d) => s + d.sales, 0),
    }),
    [data]
  );

  if (data.length === 0) {
    return <p className="py-8 text-sm text-[#5B665F]">Sem movimentações registadas.</p>;
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) =>
      mode === 'inflows'
        ? [d.inflows]
        : mode === 'outflows'
          ? [d.outflows]
          : mode === 'sales'
            ? [d.sales]
            : [d.inflows, d.outflows, d.sales]
    )
  );
  const summaryMax = Math.max(1, totals.inflows, totals.outflows, totals.sales);
  const activeDay = hoveredIdx !== null ? data[hoveredIdx] : null;
  const chartHeight = variant === 'hero' ? 236 : 148;
  const isHero = variant === 'hero';
  const showInflows = mode === 'all' || mode === 'inflows';
  const showOutflows = mode === 'all' || mode === 'outflows';
  const showSales = mode === 'all' || mode === 'sales';

  const tickValues = [maxVal, Math.round(maxVal * 0.66), Math.round(maxVal * 0.33), 0];

  return (
    <div className="space-y-4">
      {/* Interactive Legend / Series Filter + Live Readout */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {isHero ? (
          <SegmentedTabs
            ariaLabel="Filtrar séries do gráfico"
            variant="white"
            value={mode}
            onChange={setMode}
            options={[
              { id: 'all', label: 'Todas' },
              { id: 'inflows', label: 'Entradas' },
              { id: 'outflows', label: 'Saídas' },
              { id: 'sales', label: 'Vendas' },
            ]}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#5B665F]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#1E4D3B]" /> Entradas
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#D97706]" /> Saídas totais
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#4E8C6F]" /> Vendas diárias
            </span>
          </div>
        )}

        <div className="min-h-[26px] text-right tabular-nums text-xs font-medium text-[#1A241E]">
          {activeDay ? (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-[#C7DCD1] bg-[#EAF2EE]/70 px-3 py-1">
              <span className="font-mono-num text-[11px] font-semibold text-[#1E4D3B]">
                {activeDay.date}
              </span>
              <span className="text-[#C7DCD1]" aria-hidden="true">
                |
              </span>
              <span className="font-semibold text-[#1E4D3B]">+{activeDay.inflows} ent.</span>
              <span className="font-semibold text-[#B45309]">-{activeDay.outflows} saídas</span>
              <span className="font-semibold text-[#15803D]">{activeDay.sales} vendas</span>
            </div>
          ) : (
            <div className="inline-flex flex-wrap items-center gap-3.5 text-[11px] text-[#5B665F]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#1E4D3B]" /> Entradas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#D97706]" /> Saídas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#4E8C6F]" /> Vendas
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Liquid Vessel Columns Stage */}
      <div className="relative">
        <div className="overflow-x-auto pb-1">
          <div className="relative min-w-[500px] sm:min-w-0">
            {/* Y-Axis Hairline Grid */}
            <div
              className="pointer-events-none absolute inset-x-0 top-2 flex flex-col justify-between pl-8"
              style={{ height: chartHeight }}
              aria-hidden="true"
            >
              {tickValues.map((tv, i) => (
                <div key={i} className="relative flex w-full items-center">
                  <span className="font-mono-num absolute -left-8 w-7 text-right text-[10px] text-[#8A948D]">
                    {tv}
                  </span>
                  <div
                    className={`h-px w-full ${
                      i === tickValues.length - 1 ? 'bg-[#D5D1C5]' : 'border-t border-dashed border-[#E8E5DC]'
                    }`}
                  />
                </div>
              ))}
            </div>

            <div
              key={mode}
              className="relative grid grid-cols-10 items-end gap-2 pl-9 pt-2"
              style={{ height: chartHeight + 36 }}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              {data.map((d, idx) => {
                const inPct = d.inflows > 0 ? Math.max(8, Math.round((d.inflows / maxVal) * 100)) : 0;
                const outPct = d.outflows > 0 ? Math.max(8, Math.round((d.outflows / maxVal) * 100)) : 0;
                const salePct = d.sales > 0 ? Math.max(8, Math.round((d.sales / maxVal) * 100)) : 0;
                const shortDate = d.date.slice(5);
                const isHovered = hoveredIdx === idx;
                const dimmed = hoveredIdx !== null && !isHovered;
                const barWidthClass =
                  mode === 'all' ? (isHero ? 'w-4 sm:w-5' : 'w-2') : isHero ? 'w-9 sm:w-11' : 'w-5';
                const vesselClass = isHero ? 'liquid-track-subtle' : 'bg-transparent';

                return (
                  <button
                    key={d.date}
                    type="button"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onBlur={() => setHoveredIdx(null)}
                    aria-label={`${d.date}: Entradas ${d.inflows}, Saídas ${d.outflows}, Vendas ${d.sales}`}
                    className={`group relative flex h-full flex-col items-center justify-end gap-2 rounded-xl px-1 pb-1 transition-all duration-200 ${
                      isHovered ? 'bg-[#EAF2EE]/60' : 'bg-transparent'
                    } ${dimmed ? 'opacity-35' : 'opacity-100'}`}
                  >
                    <div
                      className="flex w-full items-end justify-center gap-1"
                      style={{ height: chartHeight }}
                    >
                      {showInflows ? (
                        <div className={`liquid-col-vessel h-full ${barWidthClass} ${vesselClass}`}>
                          <div className="flex h-full w-full items-end">
                            {inPct > 0 ? (
                              <div className="relative w-full" style={{ height: `${inPct}%` }}>
                                <div
                                  className={`liquid-col-fill liquid-forest ${
                                    isHovered ? 'liquid-col-fill-active' : ''
                                  }`}
                                  style={{ animationDelay: `${idx * 30}ms` }}
                                >
                                  {isHovered ? (
                                    <div className="liquid-surface-wave" aria-hidden="true">
                                      <svg viewBox="0 0 120 12" preserveAspectRatio="none">
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6 L120,12 L0,12 Z"
                                          fill="#27644C"
                                        />
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6"
                                          fill="none"
                                          stroke="rgba(255,255,255,0.45)"
                                          strokeWidth="1.2"
                                        />
                                      </svg>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {showOutflows ? (
                        <div className={`liquid-col-vessel h-full ${barWidthClass} ${vesselClass}`}>
                          <div className="flex h-full w-full items-end">
                            {outPct > 0 ? (
                              <div className="relative w-full" style={{ height: `${outPct}%` }}>
                                <div
                                  className={`liquid-col-fill liquid-amber ${
                                    isHovered ? 'liquid-col-fill-active' : ''
                                  }`}
                                  style={{ animationDelay: `${idx * 30 + 35}ms` }}
                                >
                                  {isHovered ? (
                                    <div
                                      className="liquid-surface-wave liquid-surface-wave-alt"
                                      aria-hidden="true"
                                    >
                                      <svg viewBox="0 0 120 12" preserveAspectRatio="none">
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6 L120,12 L0,12 Z"
                                          fill="#EA922B"
                                        />
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6"
                                          fill="none"
                                          stroke="rgba(255,255,255,0.48)"
                                          strokeWidth="1.2"
                                        />
                                      </svg>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {showSales ? (
                        <div className={`liquid-col-vessel h-full ${barWidthClass} ${vesselClass}`}>
                          <div className="flex h-full w-full items-end">
                            {salePct > 0 ? (
                              <div className="relative w-full" style={{ height: `${salePct}%` }}>
                                <div
                                  className={`liquid-col-fill liquid-sage ${
                                    isHovered ? 'liquid-col-fill-active' : ''
                                  }`}
                                  style={{ animationDelay: `${idx * 30 + 70}ms` }}
                                >
                                  {isHovered ? (
                                    <div className="liquid-surface-wave" aria-hidden="true">
                                      <svg viewBox="0 0 120 12" preserveAspectRatio="none">
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6 L120,12 L0,12 Z"
                                          fill="#5BA381"
                                        />
                                        <path
                                          d="M0,6 Q15,1 30,6 T60,6 T90,6 T120,6"
                                          fill="none"
                                          stroke="rgba(255,255,255,0.46)"
                                          strokeWidth="1.2"
                                        />
                                      </svg>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <span
                      className={`font-mono-num text-[10px] transition-colors ${
                        isHovered ? 'font-semibold text-[#1E4D3B]' : 'text-[#5B665F]'
                      }`}
                    >
                      {shortDate}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white/95 to-transparent sm:hidden"
          aria-hidden="true"
        />
      </div>

      {/* Liquid 10-Day Summary KPI Bars */}
      <div className="grid grid-cols-1 gap-4 border-t border-[#E2DFD5] pt-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-[#E2DFD5]">
        {[
          {
            label: 'Entradas (10d)',
            value: `+${totals.inflows}`,
            pct: Math.round((totals.inflows / summaryMax) * 100),
            fill: 'liquid-forest-x',
            text: 'text-[#1E4D3B]',
          },
          {
            label: 'Saídas totais',
            value: `-${totals.outflows}`,
            pct: Math.round((totals.outflows / summaryMax) * 100),
            fill: 'liquid-amber-x',
            text: 'text-[#B45309]',
          },
          {
            label: 'Vendas diárias',
            value: `${totals.sales}`,
            pct: Math.round((totals.sales / summaryMax) * 100),
            fill: 'liquid-sage-x',
            text: 'text-[#15803D]',
          },
        ].map((metric, idx) => (
          <div
            key={metric.label}
            className="space-y-2 sm:px-5 first:sm:pl-0 last:sm:pr-0"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[#5B665F]">{metric.label}</span>
              <span className={`tabular-display text-xl font-bold ${metric.text}`}>
                {metric.value}
              </span>
            </div>
            <div className="liquid-track h-2.5 w-full overflow-hidden rounded-full">
              <div
                className={`liquid-bar-x h-full rounded-full ${metric.fill}`}
                style={{
                  width: `${Math.max(metric.pct > 0 ? 6 : 0, metric.pct)}%`,
                  animationDelay: `${180 + idx * 90}ms`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TargetContributionGrid({
  days,
  selectedDate,
  onSelectDate,
  mode,
}: {
  days: CalendarDaySummary[];
  selectedDate: string | null;
  onSelectDate: (day: CalendarDaySummary) => void;
  mode: 'week' | 'month' | 'year';
}) {
  const statusStyles: Record<CalendarDaySummary['status'], string> = {
    green: 'bg-[#15803D] border-[#15803D] text-white',
    orange: 'bg-[#D97706] border-[#D97706] text-white',
    red: 'bg-[#C53030] border-[#C53030] text-white',
    gray: 'bg-[#ECEAE2] border-[#DCD9CE] text-[#5B665F]',
  };

  if (mode === 'week' || mode === 'month') {
    return (
      <div className="overflow-x-auto pb-1">
        <div className="grid min-w-[480px] grid-cols-7 gap-2 sm:min-w-0">
          {days.map((d) => {
            const isSel = selectedDate === d.date;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => onSelectDate(d)}
                title={`${d.date} · ${d.soldQty}/${d.targetQty} un. (${d.pct}%)`}
                className={`pressable flex flex-col items-start justify-between rounded-lg border p-2.5 text-left hover:-translate-y-0.5 ${
                  statusStyles[d.status]
                } ${isSel ? 'ring-2 ring-[#1E4D3B] ring-offset-2 ring-offset-white' : ''}`}
              >
                <span className="font-mono-num text-[11px] font-medium opacity-90">
                  {d.date.slice(5)}
                </span>
                <span className="tabular-nums mt-1 text-sm font-semibold">
                  {d.hasRecord ? `${d.soldQty}/${d.targetQty}` : '—'}
                </span>
                <span className="tabular-nums text-[10px] opacity-85">
                  {d.hasRecord ? `${d.pct}%` : 'Sem reg.'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const weeks: CalendarDaySummary[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="inline-flex gap-1">
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-1">
            {week.map((d) => {
              const isSel = selectedDate === d.date;
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => onSelectDate(d)}
                  aria-label={`${d.date}: ${d.hasRecord ? `${d.soldQty} de ${d.targetQty} vendidas` : 'Sem registo'}`}
                  title={`${d.date}: ${d.hasRecord ? `${d.soldQty}/${d.targetQty} (${d.pct}%)` : 'Sem registo'}`}
                  className={`h-3.5 w-3.5 rounded-[3px] border transition-transform duration-150 hover:scale-125 ${
                    statusStyles[d.status]
                  } ${isSel ? 'ring-2 ring-[#1A241E] ring-offset-1' : ''}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
