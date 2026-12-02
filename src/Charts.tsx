// Small hand-drawn SVG charts: four charts do not justify a charting library,
// and these stay inside the app's palette and type.

import { useLayoutEffect, useRef, useState } from "react";

export interface Series { key: string; label: string; color: string }

// Axis text is 11 px (.chart .axis). The SVG is drawn at its real width, one unit
// per pixel: stretched to its panel, 11 px labels were drawn at ~24 px and the
// margins, sized for 11 px, cut them off.
const AXIS_PX = 11;
let ctx: CanvasRenderingContext2D | null = null;
const textWidth = (s: string, weight = 400) => {
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return s.length * AXIS_PX * 0.62;
  ctx.font = `${weight} ${AXIS_PX}px ${getComputedStyle(document.body).getPropertyValue("--sans") || "sans-serif"}`;
  return ctx.measureText(s).width;
};

// The width a chart has to draw in, followed as the panel resizes.
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.floor(el.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function BarChart(props: {
  data: { label: string; values: Record<string, number> }[];
  series: Series[];
  height?: number;
  labelEvery?: number;
  ariaLabel: string;
  format?: (v: number) => string;
  // Optional text over each bar (e.g. a rate), so the stack is read without hovering.
  barLabel?: (i: number) => string;
}) {
  const { data, series, height = 180, labelEvery: every = 1, ariaLabel, format = String, barLabel } = props;
  const [ref, box] = useWidth();
  const totals = data.map((d) => series.reduce((n, s) => n + (d.values[s.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(max)) - 1);
  const niceMax = max <= 5 ? max : Math.ceil(max / (5 * mag)) * 5 * mag;
  const ticks = [...new Set([0, niceMax / 2, niceMax].map((v) => Math.round(v)))]; // max 1 would repeat a tick
  const top = barLabel ? 24 : 14, bottom = 26;
  const left = Math.ceil(Math.max(...ticks.map((t) => textWidth(format(t))))) + 10;
  // Fit inside the panel on mobile whenever each bar keeps >= 8 px of slot width
  // (covers 12 months, 14 days, 24 hours, and 30-day charts without sideways scroll).
  const W = Math.max(box || 280, left + data.length * 8 + 6, 240);
  const plotH = height - top - bottom;
  const step = (W - left) / data.length;
  const barW = Math.max(4, Math.min(28, step * 0.65));
  const y = (v: number) => top + plotH - (v / niceMax) * plotH;
  // Axis labels never touch: skip intermediate labels automatically on narrow screens.
  const widest = Math.max(0, ...data.map((d) => textWidth(d.label)));
  const labelEvery = Math.max(every, Math.ceil((widest + 8) / step));
  // A label over a bar only when it fits its slot; the bar's tooltip still has it.
  const fits = (s: string) => textWidth(s, 600) <= step - 2;

  return (
    <div className="chart-scroll" ref={ref}>
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel} className="chart">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W} y1={y(t)} y2={y(t)} className="grid" />
            <text x={left - 6} y={y(t) + 4} className="axis" textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          let acc = 0;
          const x = left + i * step + (step - barW) / 2;
          const lw = textWidth(d.label);
          return (
            <g key={d.label}>
              {series.map((s) => {
                const v = d.values[s.key] ?? 0;
                if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v);
                acc += v;
                return <rect key={s.key} x={x} y={y1} width={barW} height={Math.max(0, y0 - y1)} rx={2} fill={s.color}><title>{`${d.label}: ${format(v)} ${s.label.toLowerCase()}`}</title></rect>;
              })}
              {barLabel && totals[i] && fits(barLabel(i)) ? <text x={x + barW / 2} y={y(totals[i]) - 6} className="axis bar-label" textAnchor="middle">{barLabel(i)}</text> : null}
              {i % labelEvery === 0 ? <text x={Math.min(Math.max(x + barW / 2, left + lw / 2), W - lw / 2 - 1)} y={height - 8} className="axis" textAnchor="middle">{d.label}</text> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function HBars({ rows, valueLabel }: { rows: { label: string; value: number; note?: string }[]; valueLabel: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="hbar-label">{r.label}</span>
          <span className="hbar-track"><span className="hbar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="hbar-value">{valueLabel(r.value)}{r.note ? <span className="muted"> · {r.note}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>
      ))}
    </div>
  );
}

// Slices in the app's palette, darkest first, so the biggest share reads first.
export const PALETTE = ["var(--ink)", "var(--cup)", "var(--chart-3)", "var(--chart-2)", "var(--ink-soft)", "#cdb8a5", "var(--cup-dark)"];

// A ring with its legend: what each part is worth and its share of the whole.
export function Donut({ rows, format, ariaLabel, center }: { rows: { label: string; value: number }[]; format: (v: number) => string; ariaLabel: string; center?: string }) {
  // Past six slices the rest are lumped together so the ring stays legible.
  const shown = rows.length > 6 ? [...rows.slice(0, 5), { label: "Otros", value: rows.slice(5).reduce((n, r) => n + r.value, 0) }] : rows;
  const total = shown.reduce((n, r) => n + r.value, 0);
  const R = 15.915; // a circumference of 100 makes each dash its percentage
  let acc = 0;
  return (
    <div className="donut">
      <svg viewBox="0 0 42 42" role="img" aria-label={ariaLabel} className="donut-ring">
        <circle cx="21" cy="21" r={R} fill="none" className="donut-track" strokeWidth="6" />
        {total > 0
          ? shown.map((r, i) => {
              const pct = (r.value / total) * 100;
              const offset = 25 - acc; // start at twelve o'clock
              acc += pct;
              return (
                <circle key={r.label} cx="21" cy="21" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="6" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={offset}>
                  <title>{`${r.label}: ${format(r.value)}`}</title>
                </circle>
              );
            })
          : null}
        {center ? <text x="21" y="22.8" textAnchor="middle" className="donut-center">{center}</text> : null}
      </svg>
      <ul className="donut-legend">
        {shown.map((r, i) => (
          <li key={r.label}>
            <i style={{ background: PALETTE[i % PALETTE.length] }} />
            {/* Label on top, amount and share below: a long name never squeezes a number. */}
            <span className="donut-text">
              <span className="donut-label">{r.label}</span>
              <span className="donut-value">{format(r.value)}<span className="muted">{` ${total ? Math.round((r.value / total) * 100) : 0} %`}</span></span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
