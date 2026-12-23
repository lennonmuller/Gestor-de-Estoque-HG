import React from 'react';
import type { AlertSeverity, CalendarDaySummary } from '../domain/types';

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

  const barColors: Record<string, string> = {
    forest: '#1E4D3B',
    green: '#15803D',
    yellow: '#CA8A04',
    orange: '#D97706',
    red: '#C53030',
  };

  return (
    <div className="space-y-3">
      {items.map((item, idx) => {
        const pct = Math.max(item.value > 0 ? 4 : 0, Math.round((item.value / maxVal) * 100));
        const color = barColors[item.tone || 'forest'] || '#1E4D3B';
        return (
          <div key={`${item.label}_${idx}`} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <div className="min-w-0 truncate font-medium text-[#1A241E]">
                {item.label}
                {item.sub ? (
                  <span className="ml-2 text-xs font-normal text-[#5B665F]">· {item.sub}</span>
                ) : null}
              </div>
              <span className="font-mono-num shrink-0 text-xs font-semibold text-[#1A241E]">
                {item.value} un.
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#EFECE4]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${pct}%`, backgroundColor: color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function FlowsComparisonChart({
  data,
}: {
  data: Array<{ date: string; inflows: number; outflows: number; sales: number }>;
}) {
  if (data.length === 0) {
    return <p className="py-8 text-sm text-[#5B665F]">Sem movimentações registadas.</p>;
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [d.inflows, d.outflows, d.sales])
  );

  return (
    <div className="space-y-3">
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

      <div className="overflow-x-auto pb-1">
        <div className="grid min-w-[420px] grid-cols-10 items-end gap-2 pt-2 sm:min-w-0" style={{ height: 170 }}>
          {data.map((d) => {
            const inH = Math.round((d.inflows / maxVal) * 124);
            const outH = Math.round((d.outflows / maxVal) * 124);
            const saleH = Math.round((d.sales / maxVal) * 124);
            const shortDate = d.date.slice(5);
            return (
              <div
                key={d.date}
                className="flex h-full flex-col items-center justify-end gap-1.5"
                title={`${d.date}: Entradas ${d.inflows} · Saídas ${d.outflows} · Vendas ${d.sales}`}
              >
                <div className="flex w-full items-end justify-center gap-1" style={{ height: 130 }}>
                  <div
                    className="w-2 rounded-t-sm bg-[#1E4D3B]"
                    style={{ height: Math.max(d.inflows > 0 ? 3 : 0, inH) }}
                  />
                  <div
                    className="w-2 rounded-t-sm bg-[#D97706]"
                    style={{ height: Math.max(d.outflows > 0 ? 3 : 0, outH) }}
                  />
                  <div
                    className="w-2 rounded-t-sm bg-[#4E8C6F]"
                    style={{ height: Math.max(d.sales > 0 ? 3 : 0, saleH) }}
                  />
                </div>
                <span className="font-mono-num text-[10px] text-[#5B665F]">{shortDate}</span>
              </div>
            );
          })}
        </div>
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
                className={`flex flex-col items-start justify-between rounded-lg border p-2.5 text-left transition-transform hover:scale-[1.02] ${
                  statusStyles[d.status]
                } ${isSel ? 'ring-2 ring-[#1E4D3B] ring-offset-2 ring-offset-white' : ''}`}
              >
                <span className="font-mono-num text-[11px] font-medium opacity-90">
                  {d.date.slice(5)}
                </span>
                <span className="font-mono-num mt-1 text-sm font-semibold">
                  {d.hasRecord ? `${d.soldQty}/${d.targetQty}` : '—'}
                </span>
                <span className="font-mono-num text-[10px] opacity-85">
                  {d.hasRecord ? `${d.pct}%` : 'Sem reg.'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Year mode: compact GitHub-style columns of 7 days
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
                  className={`h-3.5 w-3.5 rounded-[3px] border transition-transform hover:scale-125 ${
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
