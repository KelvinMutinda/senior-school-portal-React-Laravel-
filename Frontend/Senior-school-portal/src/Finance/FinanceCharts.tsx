

export interface Slice {
  label: string;
  value: number;
}

const COLORS = ["#1f6f5b", "#d4a017", "#3b6fb6", "#b4533c", "#7a5ca8"];
const money = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
const total = (data: Slice[]) => data.reduce((s, d) => s + d.value, 0);

export function DonutChart({ data, label, format = money }: { data: Slice[]; label: string; format?: (n: number) => string }) {
  const sum = Math.max(1, total(data));
  let start = 0;
  return (
    <div className="fc-donut">
      <svg viewBox="0 0 42 42" role="img" aria-label={label}>
        {data.map((d, i) => {
          const share = (d.value / sum) * 100;
          const offset = 25 - start;
          start += share;
          return (
            <circle key={d.label} cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6"
              stroke={COLORS[i % COLORS.length]} strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={offset} />
          );
        })}
      </svg>
      <ul>
        {data.map((d, i) => (
          <li key={d.label}>
            <i style={{ background: COLORS[i % COLORS.length] }} />
            <span>{d.label}</span>
            <b>{format(d.value)}</b>
            <small>{Math.round((d.value / sum) * 100)}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BarList({ data, max }: { data: (Slice & { note?: string })[]; max?: number }) {
  const top = max ?? Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="fc-bars">
      {data.map((d) => (
        <li key={d.label}>
          <div><span>{d.label}</span><b>{d.note ?? money(d.value)}</b></div>
          <div className="fc-track"><i style={{ width: `${Math.min(100, (d.value / top) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

export function LineChart({ labels, series }: { labels: string[]; series: { name: string; values: number[] }[] }) {
  const W = 320;
  const H = 140;
  const P = 10;
  const top = Math.max(1, ...series.flatMap((s) => s.values));
  const x = (i: number) => P + (i * (W - P * 2)) / Math.max(1, labels.length - 1);
  const y = (v: number) => H - P - (v / top) * (H - P * 2);
  return (
    <div className="fc-line">
      <div className="fc-legend">
        {series.map((s, i) => (
          <span key={s.name}>
            <i style={{ background: COLORS[i] }} />
            {s.name}: {money(s.values[s.values.length - 1] ?? 0)}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.name).join(" and ")}>
        {[0, 0.5, 1].map((g) => (
          <line key={g} x1={P} x2={W - P} y1={y(top * g)} y2={y(top * g)} className="fc-grid-line" />
        ))}
        {series.map((s, i) => (
          <g key={s.name} stroke={COLORS[i]} fill={COLORS[i]}>
            <polyline fill="none" strokeWidth="2" points={s.values.map((v, n) => `${x(n)},${y(v)}`).join(" ")} />
            {s.values.map((v, n) => (
              <circle key={n} cx={x(n)} cy={y(v)} r="3" stroke="none">
                <title>{`${s.name}, ${labels[n]}: ${money(v)}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="fc-axis">{labels.map((l) => <small key={l}>{l}</small>)}</div>
    </div>
  );
}