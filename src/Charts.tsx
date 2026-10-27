// Small hand-drawn SVG charts: four charts do not justify a charting library,
// and these stay inside the app's palette and type.

export interface Series { key: string; label: string; color: string }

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
  const { data, series, height = 180, labelEvery = 1, ariaLabel, format = String, barLabel } = props;
  const totals = data.map((d) => series.reduce((n, s) => n + (d.values[s.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(max)) - 1);
  const niceMax = max <= 5 ? max : Math.ceil(max / (5 * mag)) * 5 * mag;
  const W = Math.max(320, data.length * 22);
  const top = barLabel ? 24 : 14, bottom = 26, left = Math.max(30, format(niceMax).length * 6.5 + 8);
  const plotH = height - top - bottom;
  const step = (W - left) / data.length;
  const barW = Math.max(4, Math.min(28, step * 0.62));
  const y = (v: number) => top + plotH - (v / niceMax) * plotH;
  const ticks = [...new Set([0, niceMax / 2, niceMax].map((v) => Math.round(v)))]; // max 1 would repeat a tick

  return (
    <div className="chart-scroll">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel} className="chart" preserveAspectRatio="xMinYMid meet">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W} y1={y(t)} y2={y(t)} className="grid" />
            <text x={left - 6} y={y(t) + 4} className="axis" textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          let acc = 0;
          const x = left + i * step + (step - barW) / 2;
          return (
            <g key={d.label}>
              {series.map((s) => {
                const v = d.values[s.key] ?? 0;
                if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v);
                acc += v;
                return <rect key={s.key} x={x} y={y1} width={barW} height={Math.max(0, y0 - y1)} rx={2} fill={s.color}><title>{`${d.label}: ${format(v)} ${s.label.toLowerCase()}`}</title></rect>;
              })}
              {barLabel && totals[i] ? <text x={x + barW / 2} y={y(totals[i]) - 6} className="axis bar-label" textAnchor="middle">{barLabel(i)}</text> : null}
              {i % labelEvery === 0 ? <text x={x + barW / 2} y={height - 8} className="axis" textAnchor="middle">{d.label}</text> : null}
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
