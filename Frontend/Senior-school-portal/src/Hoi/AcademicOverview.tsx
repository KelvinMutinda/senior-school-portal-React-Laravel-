import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DashboardLayout } from "./HoiDashboard";
import { apiUrl, authHeaders } from "../api/authApi";

export type Grade = 10 | 11 | 12;
type GradeFilter = "all" | Grade;

/** Pass rate and performance bands for one class, from learners' real averages. */
export interface BandStats {
  n: number;                         // learners with marks
  pass: number;                      // % of learners averaging 50 or more
  below: number;                     // shares as 0 to 1
  approaching: number;
  meeting: number;
  exceeding: number;
  belowCount: number;                // learners averaging under 40
}

export interface ClassRow {
  id: string;
  grade: Grade;
  teacher: string;
  learners: number;
  stats: BandStats | null;
  prevStats: BandStats | null;
}

export interface ExamOption {
  id: number;
  name: string;
}

/** Exactly what AcademicOverviewController@show returns. */
export interface OverviewData {
  yearLabel: string;
  exams: ExamOption[];
  examId: number | null;
  examName: string;
  prevName: string | null;           // the exam this one is compared with
  classes: ClassRow[];
  subjects: string[];
  means: (number | null)[][];        // [class][subject] mean %, null when there are no marks
  prev: (number | null)[][];         // same shape, previous exam
  offered: boolean[][];              // [class][subject] does this class take the subject?
  submitted: boolean[][];            // [class][subject] are the marks in?
  attendance: (number | null)[];     // per class, %
  trend: { labels: string[]; byGrade: Record<Grade, (number | null)[]> };
}

interface Props {
  onNavigate?: (target: "results") => void;
}

/* ================================================================== */
/* Shell: the shared HOI sidebar and header from HoiDashboard.tsx      */
/* ================================================================== */

/** Sidebar + header. Other HOI pages that import Shell from this file keep working. */
export function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DashboardLayout
      role="HOI"
      user={{ name: "Head of Institution", roleLabel: "HOI" }}
      title={title}
    >
      {children}
    </DashboardLayout>
  );
}

const TARGET = 65;                    // school target mean (%)
const GRADES: Grade[] = [10, 11, 12];

const DEPARTMENTS: { name: string; subjects: string[] }[] = [
  { name: "Mathematics & Sciences", subjects: ["Mathematics", "Physics", "Chemistry", "Biology"] },
  { name: "Languages", subjects: ["English", "Kiswahili"] },
  { name: "Humanities", subjects: ["History", "Geography", "CRE"] },
  { name: "Business", subjects: ["Business"] },
];

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
const wavg = (vals: number[], weights: number[]) => {
  const w = weights.reduce((a, b) => a + b, 0);
  return w ? vals.reduce((s, v, i) => s + v * weights[i], 0) / w : 0;
};
const f1 = (n: number) => n.toFixed(1);

const tier = (v: number) => (v >= 75 ? 5 : v >= 65 ? 4 : v >= 55 ? 3 : v >= 45 ? 2 : 1);
const barTone = (v: number) => (v >= 65 ? "hi" : v >= 55 ? "ok" : "lo");

const ICONS: Record<string, string> = {
  chart: "M4 19V5M4 19h16M8 15l4-4 3 3 5-6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  clip: "M9 4h6v3H9zM7 6H5v14h14V6h-2M9 12h6M9 16h4",
  alert: "M12 4l9 16H3zM12 10v4M12 17.5v.01",
  print: "M7 9V4h10v5M7 17H5v-6h14v6h-2M7 14h10v6H7z",
  arrow: "M5 12h14M13 6l6 6-6 6",
  trophy: "M8 4h8v5a4 4 0 01-8 0zM8 6H5v1a3 3 0 003 3M16 6h3v1a3 3 0 01-3 3M12 13v4M9 20h6",
};
function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/* up / down arrow with the change in percentage points. `invert` = lower is better */
function Delta({ v, invert = false, unit = " pts" }: { v: number; invert?: boolean; unit?: string }) {
  const r = Math.round(v * 10) / 10;
  if (r === 0) return <span className="ao-delta flat">– 0{unit}</span>;
  const good = invert ? r < 0 : r > 0;
  return (
    <span className={`ao-delta ${good ? "up" : "down"}`}>
      {r > 0 ? "▲" : "▼"} {r > 0 ? "+" : "−"}{Math.abs(r).toFixed(1)}{unit}
    </span>
  );
}

function Panel({ id, title, aside, children }: { id?: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="ss-card ss-panel ao-panel" aria-labelledby={id ? `${id}-t` : undefined}>
      <header><h3 id={id ? `${id}-t` : undefined}>{title}</h3>{aside}</header>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Trend chart (inline SVG, no chart library)                          */
/* ------------------------------------------------------------------ */

function TrendChart({ labels, series, focus }: { labels: string[]; series: { grade: Grade; values: number[] }[]; focus: GradeFilter }) {
  const W = 640, H = 240, L = 40, R = 42, T = 14, B = 32;
  const all = series.flatMap((s) => s.values).concat(TARGET);
  const lo = Math.floor(Math.min(...all) / 5) * 5 - 5;
  const hi = Math.ceil(Math.max(...all) / 5) * 5 + 5;
  const x = (i: number) => L + (i * (W - L - R)) / (labels.length - 1);
  const y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const ticks: number[] = [];
  for (let t = lo; t <= hi; t += 5) ticks.push(t);

  /* end-of-line labels: keep at least 13px apart so G10/G11/G12 never overlap */
  const ends = series.map((s) => ({ grade: s.grade, y: y(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
  const labelY = (g: Grade) => ends.find((e) => e.grade === g)!.y;

  return (
    <svg className="ao-chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Mean score by assessment. ${series.map((s) => `Grade ${s.grade}: ${s.values.map(f1).join(", ")}`).join(". ")}. School target ${TARGET} percent.`}>
      {ticks.map((t) => (
        <g key={t}>
          <line className="ao-grid" x1={L} x2={W - R} y1={y(t)} y2={y(t)} />
          <text className="ao-axis" x={L - 8} y={y(t) + 4} textAnchor="end">{t}</text>
        </g>
      ))}
      {labels.map((l, i) => (
        <text key={l + i} className="ao-axis" x={x(i)} y={H - 10} textAnchor="middle">{l}</text>
      ))}
      <line className="ao-target" x1={L} x2={W - R} y1={y(TARGET)} y2={y(TARGET)} />
      <text className="ao-axis ao-target-l" x={L + 6} y={y(TARGET) - 6}>Target {TARGET}%</text>
      {series.map((s, si) => {
        const dim = focus !== "all" && focus !== s.grade;
        const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
        return (
          <g key={s.grade} className={`ao-line ao-s${si + 1}${dim ? " is-dim" : ""}`}>
            <polyline points={pts} />
            {s.values.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r={i === s.values.length - 1 ? 4.5 : 3.2}>
                <title>{`Grade ${s.grade} · ${labels[i]}: ${f1(v)}%`}</title>
              </circle>
            ))}
            <text x={x(s.values.length - 1) + 10} y={labelY(s.grade) + 4}>G{s.grade}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Loading, error and the page itself                                  */
/* ------------------------------------------------------------------ */

const messageFrom = async (res: Response): Promise<string> => {
  if (res.status === 401) return "Your session has ended. Please sign in again.";
  if (res.status === 403) return "You do not have permission to see this page.";
  try {
    const body = await res.json();
    if (body?.message) return body.message as string;
  } catch {
    /* not JSON */
  }
  return `Could not load the academic overview (${res.status}).`;
};

function AcademicOverviewContent({ onNavigate }: Props) {
  const [examId, setExamId] = useState<number | null>(null);   // null = let the server pick the latest exam with marks
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (id: number | null, signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const qs = id ? `?exam_type_id=${id}` : "";
      const res = await fetch(apiUrl(`/academic/overview${qs}`), { headers: authHeaders(), signal });
      if (!res.ok) throw new Error(await messageFrom(res));
      setData((await res.json()) as OverviewData);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(
        err instanceof TypeError
          ? "Could not reach the server. Check that the backend is running."
          : err instanceof Error
            ? err.message
            : "Could not load the academic overview.",
      );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    void load(examId, ctl.signal);
    return () => ctl.abort();
  }, [load, examId]);

  return (
    <>
      {error && (
        <p className="ss-field-err" role="alert" style={{ display: "flex", alignItems: "center", gap: 12, margin: "0 0 16px" }}>
          {error}
          <button type="button" className="ss-btn ss-btn-sm" onClick={() => void load(examId)}>Retry</button>
        </p>
      )}
      {!data && loading && <p className="ss-muted" role="status">Loading the academic overview…</p>}
      {data && <Overview data={data} loading={loading} onExam={setExamId} onNavigate={onNavigate} />}
    </>
  );
}

type SortKey = "class" | "learners" | "mean" | "change" | "pass" | "attendance" | "marks";

function Overview({ data, loading, onExam, onNavigate }: {
  data: OverviewData; loading: boolean; onExam: (id: number) => void; onNavigate?: (target: "results") => void;
}) {
  const [grade, setGrade] = useState<GradeFilter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "mean", dir: -1 });

  /* one row per class with everything the page needs */
  const rows = useMemo(() => data.classes.map((c, i) => {
    const cur = nums(data.means[i]);
    const mean = avg(cur);
    const prevMean = nums(data.prev[i]).length ? avg(nums(data.prev[i])) : mean;
    const offered = data.offered[i].filter(Boolean).length;
    const done = data.submitted[i].filter((s, si) => s && data.offered[i][si]).length;
    const pass = c.stats?.pass ?? 0;
    return {
      ...c, idx: i, mean, hasMeans: cur.length > 0, prevMean, change: mean - prevMean,
      pass, prevPass: c.prevStats?.pass ?? pass, attendance: data.attendance[i] ?? null,
      offered, done, marks: offered ? (done / offered) * 100 : 100,
    };
  }), [data]);

  const visible = rows.filter((r) => grade === "all" || r.grade === grade);
  const learners = visible.map((r) => r.learners);
  const hasAnyMarks = rows.some((r) => r.hasMeans);

  /* ---- headline numbers ---- */
  const k = useMemo(() => {
    const withMeans = visible.filter((r) => r.hasMeans);
    const w = withMeans.map((r) => r.learners);
    const mean = wavg(withMeans.map((r) => r.mean), w);
    const prevMean = wavg(withMeans.map((r) => r.prevMean), w);
    const sw = visible.map((r) => r.stats?.n ?? 0);
    const pass = wavg(visible.map((r) => r.pass), sw);
    const prevPass = wavg(visible.map((r) => r.prevPass), sw);
    const below = visible.reduce((s, r) => s + (r.stats?.belowCount ?? 0), 0);
    const prevBelow = visible.reduce((s, r) => s + (r.prevStats?.belowCount ?? r.stats?.belowCount ?? 0), 0);
    const total = visible.reduce((s, r) => s + r.learners, 0);
    const sets = visible.reduce((s, r) => s + r.offered, 0);
    const done = visible.reduce((s, r) => s + r.done, 0);
    return { mean, prevMean, pass, prevPass, below, prevBelow, total, sets, done, outstanding: sets - done };
  }, [visible]);

  /* ---- subjects ranked by learner-weighted mean ---- */
  const subjects = useMemo(() => data.subjects.map((name, si) => {
    const w = visible.filter((r) => data.means[r.idx][si] !== null);
    const mean = wavg(w.map((r) => data.means[r.idx][si] as number), w.map((r) => r.learners));
    const wp = w.filter((r) => data.prev[r.idx][si] !== null);
    const change = wp.length
      ? wavg(wp.map((r) => data.means[r.idx][si] as number), wp.map((r) => r.learners)) - wavg(wp.map((r) => data.prev[r.idx][si] as number), wp.map((r) => r.learners))
      : 0;
    return { name, mean, change, has: w.length > 0 };
  }).sort((a, b) => Number(b.has) - Number(a.has) || b.mean - a.mean), [data, visible]);
  const ranked = subjects.filter((s) => s.has);

  /* ---- performance bands per grade ---- */
  const bandRows = GRADES.map((g) => {
    const rs = rows.filter((r) => r.grade === g);
    const n = rs.reduce((s, r) => s + r.learners, 0);
    const marked = rs.reduce((s, r) => s + (r.stats?.n ?? 0), 0);
    const share = { below: 0, approaching: 0, meeting: 0, exceeding: 0 };
    if (marked) {
      rs.forEach((r) => {
        if (!r.stats) return;
        (Object.keys(share) as (keyof typeof share)[]).forEach((key) => { share[key] += (r.stats![key] * r.stats!.n) / marked; });
      });
    }
    return { grade: g, n, marked, share };
  });

  /* ---- pass rate per grade ---- */
  const passByGrade = GRADES.map((g) => {
    const rs = rows.filter((r) => r.grade === g);
    const w = rs.map((r) => r.stats?.n ?? 0);
    const pass = wavg(rs.map((r) => r.pass), w);
    return { grade: g, pass, change: pass - wavg(rs.map((r) => r.prevPass), w) };
  });

  /* ---- marks submission ---- */
  const outstanding = visible.flatMap((r) => data.subjects
    .map((s, si) => (data.offered[r.idx][si] && !data.submitted[r.idx][si] ? { cls: r.id, subject: s } : null))
    .filter(Boolean) as { cls: string; subject: string }[]);

  const deptDefs = [...DEPARTMENTS];
  const known = new Set(DEPARTMENTS.flatMap((d) => d.subjects));
  const others = data.subjects.filter((s) => !known.has(s));
  if (others.length) deptDefs.push({ name: "Other subjects", subjects: others });
  const depts = deptDefs.map((d) => {
    const cols = d.subjects.map((s) => data.subjects.indexOf(s)).filter((i) => i >= 0);
    let total = 0, done = 0;
    visible.forEach((r) => cols.forEach((c) => {
      if (!data.offered[r.idx][c]) return;
      total++;
      if (data.submitted[r.idx][c]) done++;
    }));
    return { name: d.name, done, total, pct: total ? (done / total) * 100 : 100 };
  }).filter((d) => d.total > 0);

  /* ---- things that need the head's attention ---- */
  const attention = useMemo(() => {
    const items: { id: string; tone: "danger" | "warn" | "info"; text: string; sub: string; to: "heatmap" | "classes" | "marks" }[] = [];
    const prevLabel = data.prevName ? `since ${data.prevName}` : "since the last assessment";
    const drops: { cls: string; subject: string; from: number; to: number }[] = [];
    visible.forEach((r) => data.subjects.forEach((s, si) => {
      const now = data.means[r.idx][si], before = data.prev[r.idx][si];
      if (now !== null && before !== null && now - before <= -5) drops.push({ cls: r.id, subject: s, from: before, to: now });
    }));
    drops.sort((a, b) => (a.to - a.from) - (b.to - b.from)).slice(0, 2).forEach((d) =>
      items.push({ id: `d-${d.cls}-${d.subject}`, tone: "danger", text: `${d.subject} in ${d.cls} fell ${f1(d.from - d.to)} points`, sub: `From ${f1(d.from)}% to ${f1(d.to)}% ${prevLabel}`, to: "heatmap" }));
    const low = [...visible.filter((r) => r.hasMeans)].sort((a, b) => a.mean - b.mean)[0];
    if (low && low.mean < 58) items.push({ id: "low", tone: "warn", text: `Class ${low.id} is the lowest at ${f1(low.mean)}%`, sub: `${f1(TARGET - low.mean)} points under the school target of ${TARGET}%`, to: "classes" });
    if (k.outstanding > 0) items.push({ id: "marks", tone: "warn", text: `${k.outstanding} mark ${k.outstanding === 1 ? "set is" : "sets are"} still outstanding`, sub: "Results cannot be finalised until every set is in", to: "marks" });
    const lowAtt = visible.filter((r) => r.attendance !== null && r.attendance < 90).sort((a, b) => (a.attendance as number) - (b.attendance as number))[0];
    if (lowAtt) items.push({ id: "att", tone: "warn", text: `Attendance in ${lowAtt.id} is ${f1(lowAtt.attendance as number)}%`, sub: "Below the 90% expectation", to: "classes" });
    const best = [...ranked].sort((a, b) => b.change - a.change)[0];
    if (best && best.change >= 2) items.push({ id: "up", tone: "info", text: `${best.name} is up ${f1(best.change)} points`, sub: "The biggest improvement across the school", to: "heatmap" });
    return items.slice(0, 5);
  }, [visible, data, ranked, k.outstanding]);

  /* ---- sorted class table ---- */
  const sorted = useMemo(() => [...visible].sort((a, b) => {
    const val = (r: typeof a) => ({ class: r.id, learners: r.learners, mean: r.mean, change: r.change, pass: r.pass, attendance: r.attendance ?? -1, marks: r.marks })[sort.key];
    const va = val(a), vb = val(b);
    return (typeof va === "string" ? (va as string).localeCompare(vb as string) : (va as number) - (vb as number)) * sort.dir;
  }), [visible, sort]);

  const setSortKey = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "class" ? 1 : -1 }));
  const aria = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");
  const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const jump = (to: "heatmap" | "classes" | "marks") => goTo(`ao-${to}`);

  /* only grades that have a mark at every assessment can be drawn as a line */
  const trendSeries = GRADES
    .map((g) => ({ grade: g, values: data.trend.byGrade[g] ?? [] }))
    .filter((s) => s.values.length === data.trend.labels.length && s.values.every((v) => v !== null)) as { grade: Grade; values: number[] }[];
  const canChart = data.trend.labels.length >= 2 && trendSeries.length > 0;

  const bestSubject = ranked[0]?.name, weakestSubject = ranked[ranked.length - 1]?.name;
  /* plain function (not a component) so the header buttons keep keyboard focus after a sort */
  const sortTh = (key: SortKey, label: string, num?: boolean) => (
    <th key={key} scope="col" aria-sort={aria(key)} className={num ? "ss-num" : undefined}>
      <button type="button" className={`ao-sort${sort.key === key ? " is-on" : ""}`} onClick={() => setSortKey(key)}>
        {label}<span aria-hidden="true">{sort.key === key ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );

  if (data.exams.length === 0) {
    return (
      <div className="ao-page">
        <div className="ao-head"><div><h2 className="ao-title">Academic overview</h2>
          <p className="ao-sub">No exam types have been set up for {data.yearLabel} yet. Add them on the Marks Entry page, then come back.</p></div></div>
      </div>
    );
  }

  return (
    <div className="ao-page" aria-busy={loading}>
      {/* ── Heading + filters ── */}
      <div className="ao-head">
        <div>
          <h2 className="ao-title">Academic overview</h2>
          <p className="ao-sub">How the school is performing, where it is improving, and where to step in.</p>
        </div>
        <div className="ao-filters ao-noprint">
          <label className="ss-lab">Assessment
            <select className="ss-input" value={data.examId ?? ""} onChange={(e) => onExam(Number(e.target.value))}>
              {data.exams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <div className="ss-lab">Grade
            <div className="ss-seg ao-seg" role="group" aria-label="Filter by grade">
              {(["all", ...GRADES] as GradeFilter[]).map((g) => (
                <button key={g} type="button" aria-pressed={grade === g} onClick={() => setGrade(g)}>{g === "all" ? "All" : g}</button>
              ))}
            </div>
          </div>
          <button type="button" className="ss-btn ss-btn-sm" onClick={() => window.print()}><Icon name="print" size={15} /> Print report</button>
        </div>
      </div>

      <div className="ss-chips ao-context">
        <span className="ss-tag">{data.examName} · {data.yearLabel}</span>
        <span className="ss-tag muted">{data.prevName ? `Compared with ${data.prevName}` : "No earlier assessment to compare with"}</span>
        <span className="ss-tag muted">{visible.length} {visible.length === 1 ? "class" : "classes"} · {k.total} learners</span>
      </div>

      {!hasAnyMarks && (
        <p className="ss-note" role="status" style={{ margin: 0 }}>
          No marks have been submitted for {data.examName} yet. The figures below fill in as teachers submit their results.
        </p>
      )}

      {/* ── KPIs ── */}
      <div className="ss-kpis">
        <div className="ss-card ss-kpi">
          <div className="ss-kpi-label"><Icon name="chart" size={15} /> School mean score</div>
          <b>{f1(k.mean)}%</b>
          <div className="ss-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, k.mean)}%` }} /></div>
          <small><Delta v={k.mean - k.prevMean} /> vs previous · target {TARGET}%</small>
        </div>
        <div className="ss-card ss-kpi">
          <div className="ss-kpi-label"><Icon name="check" size={15} /> Pass rate (50% and above)</div>
          <b>{Math.round(k.pass)}%</b>
          <div className="ss-bar" aria-hidden="true"><i className="gold" style={{ width: `${Math.min(100, k.pass)}%` }} /></div>
          <small><Delta v={k.pass - k.prevPass} unit=" pts" /> vs previous</small>
        </div>
        <div className="ss-card ss-kpi">
          <div className="ss-kpi-label"><Icon name="clip" size={15} /> Marks submitted</div>
          <b>{k.sets ? Math.round((k.done / k.sets) * 100) : 0}%</b>
          <div className="ss-bar" aria-hidden="true"><i style={{ width: `${k.sets ? (k.done / k.sets) * 100 : 0}%` }} /></div>
          <small>{k.done} of {k.sets} class-subject sets{k.outstanding ? ` · ${k.outstanding} outstanding` : " · all in"}</small>
        </div>
        <div className="ss-card ss-kpi ao-kpi-risk">
          <div className="ss-kpi-label"><Icon name="alert" size={15} /> Learners below 40%</div>
          <b>{k.below}</b>
          <div className="ss-bar" aria-hidden="true"><i className="risk" style={{ width: `${k.total ? Math.min(100, (k.below / k.total) * 100 * 3) : 0}%` }} /></div>
          <small><Delta v={k.below - k.prevBelow} invert unit="" /> vs previous · {k.total ? Math.round((k.below / k.total) * 100) : 0}% of learners</small>
        </div>
      </div>

      {/* ── Trend + bands ── */}
      <div className="ss-two">
        <Panel title="Performance trend" aside={<span className="ss-muted">Mean score by assessment</span>}>
          <div className="ao-pad">
            {canChart ? (
              <>
                <div className="ao-chart-wrap"><TrendChart labels={data.trend.labels} series={trendSeries} focus={grade} /></div>
                <div className="ao-legend">
                  {trendSeries.map((s, i) => <span key={s.grade} className={`ao-key ao-s${i + 1}`}><i />Grade {s.grade}</span>)}
                  <span className="ao-key ao-kt"><i />School target {TARGET}%</span>
                </div>
              </>
            ) : (
              <p className="ss-empty">The trend appears once marks are in for at least two assessments.</p>
            )}
          </div>
        </Panel>

        <Panel title="Performance bands" aside={<span className="ss-muted">Share of learners</span>}>
          <div className="ao-pad">
            <div className="ao-bands">
              {bandRows.map((b) => (
                <div key={b.grade} className={`ao-band-row${grade !== "all" && grade !== b.grade ? " is-dim" : ""}`}>
                  <span className="ao-band-l">Grade {b.grade}<small>{b.n} learners</small></span>
                  {b.marked === 0 ? (
                    <span className="ss-muted">No marks yet</span>
                  ) : (
                    <div className="ao-stack" role="img" aria-label={`Grade ${b.grade}: ${Math.round(b.share.exceeding * 100)}% exceeding, ${Math.round(b.share.meeting * 100)}% meeting, ${Math.round(b.share.approaching * 100)}% approaching, ${Math.round(b.share.below * 100)}% below expectation`}>
                      {(["exceeding", "meeting", "approaching", "below"] as const).map((key) => (
                        <i key={key} className={`b-${key}`} style={{ width: `${b.share[key] * 100}%` }}>{b.share[key] >= 0.09 ? `${Math.round(b.share[key] * 100)}%` : ""}</i>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="ao-legend">
              <span className="ao-key"><i className="b-exceeding" />80+ Exceeding</span>
              <span className="ao-key"><i className="b-meeting" />50–79 Meeting</span>
              <span className="ao-key"><i className="b-approaching" />40–49 Approaching</span>
              <span className="ao-key"><i className="b-below" />Below 40</span>
            </div>
            <h4 className="ss-h4 ao-subhead">Pass rate by grade</h4>
            <div className="ao-passrows">
              {passByGrade.map((g) => (
                <div key={g.grade} className={`ao-passrow${grade !== "all" && grade !== g.grade ? " is-dim" : ""}`}>
                  <span>Grade {g.grade}</span>
                  <div className="ss-bar" aria-hidden="true"><i className="gold" style={{ width: `${g.pass}%` }} /></div>
                  <b>{Math.round(g.pass)}%</b>
                  <Delta v={g.change} />
                </div>
              ))}
            </div>
          </div>
        </Panel>
      </div>

      {/* ── Subjects + attention ── */}
      <div className="ss-two ao-two-b">
        <Panel title="Subject performance" aside={<span className="ss-muted">Ranked by school mean</span>}>
          {ranked.length === 0 ? (
            <p className="ss-empty ao-pad">No subject results yet.</p>
          ) : (
            <ol className="ao-subjects">
              {ranked.map((s, i) => (
                <li key={s.name}>
                  <span className="ao-rank">{i + 1}</span>
                  <div className="ao-subj-main">
                    <div className="ao-subj-top">
                      <strong>{s.name}</strong>
                      {ranked.length > 1 && s.name === bestSubject && <span className="ss-tag ok">Strongest</span>}
                      {ranked.length > 1 && s.name === weakestSubject && <span className="ss-tag warn">Needs support</span>}
                    </div>
                    <div className="ss-bar" aria-hidden="true"><i className={`ao-b-${barTone(s.mean)}`} style={{ width: `${s.mean}%` }} /></div>
                  </div>
                  <b className="ao-subj-n">{f1(s.mean)}%</b>
                  <Delta v={s.change} />
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Needs your attention" aside={<span className="ss-muted">{attention.length} {attention.length === 1 ? "item" : "items"}</span>}>
          {attention.length === 0 ? (
            <p className="ss-empty ao-pad">Nothing needs attention for this selection.</p>
          ) : (
            <ul className="ss-alerts ao-alerts">
              {attention.map((a) => (
                <li key={a.id} className={`tone-${a.tone}`}>
                  <Icon name={a.tone === "info" ? "trophy" : "alert"} size={17} />
                  <span><strong>{a.text}</strong><small>{a.sub}</small></span>
                  <button type="button" className="ss-link-btn ao-noprint" onClick={() => jump(a.to)}>View <Icon name="arrow" size={13} /></button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* ── Heatmap ── */}
      <Panel id="ao-heatmap" title="Class by subject" aside={<span className="ss-muted">Mean score % · arrows show change from the previous assessment</span>}>
        <div className="ao-pad">
          <div className="ss-scroll ao-scroll">
            <table className="ao-heat">
              <caption className="ss-sr">Mean score by class and subject</caption>
              <thead>
                <tr>
                  <th scope="col">Class</th>
                  {data.subjects.map((s) => <th key={s} scope="col" className="ss-num"><span>{s}</span></th>)}
                  <th scope="col" className="ss-num">Mean</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.id}</th>
                    {data.subjects.map((s, si) => {
                      const v = data.means[r.idx][si];
                      if (v === null) {
                        return <td key={s} className="t0" title={data.offered[r.idx][si] ? `${s} · ${r.id}: no marks yet` : `${r.id} does not take ${s}`}>–</td>;
                      }
                      const before = data.prev[r.idx][si];
                      const d = before === null ? 0 : v - before;
                      return (
                        <td key={s} className={`t${tier(v)}`} title={`${s} · ${r.id}: ${f1(v)}%${before === null ? "" : ` (${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} vs previous)`}`}>
                          {Math.round(v)}
                          {Math.abs(d) >= 4 && <em className={d > 0 ? "up" : "down"} aria-label={d > 0 ? "up" : "down"}>{d > 0 ? "▲" : "▼"}</em>}
                        </td>
                      );
                    })}
                    {r.hasMeans ? <td className={`ao-heat-mean t${tier(r.mean)}`}>{f1(r.mean)}</td> : <td className="ao-heat-mean t0">–</td>}
                  </tr>
                ))}
                <tr className="ao-heat-foot">
                  <th scope="row">School</th>
                  {data.subjects.map((s) => { const m = subjects.find((x) => x.name === s); return <td key={s}>{m?.has ? Math.round(m.mean) : "–"}</td>; })}
                  <td>{hasAnyMarks ? f1(k.mean) : "–"}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="ao-legend ao-scale">
            <span className="ao-key"><i className="t1" />Below 45</span>
            <span className="ao-key"><i className="t2" />45–54</span>
            <span className="ao-key"><i className="t3" />55–64</span>
            <span className="ao-key"><i className="t4" />65–74</span>
            <span className="ao-key"><i className="t5" />75+</span>
            <span className="ao-key"><em className="down">▼</em>/<em className="up">▲</em> change of 4 pts or more</span>
          </div>
        </div>
      </Panel>

      {/* ── Classes ── */}
      <Panel id="ao-classes" title="Classes" aside={<span className="ss-muted">Select a heading to sort</span>}>
        <div className="ao-pad">
          <div className="ss-scroll ao-scroll">
            <table className="ss-table ao-table">
              <caption className="ss-sr">Class results summary</caption>
              <thead>
                <tr>
                  {sortTh("class", "Class")}
                  {sortTh("learners", "Learners", true)}
                  {sortTh("mean", "Mean")}
                  {sortTh("change", "Change", true)}
                  {sortTh("pass", "Pass rate", true)}
                  {sortTh("attendance", "Attendance", true)}
                  {sortTh("marks", "Marks in")}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Class"><strong>{r.id}</strong>{r.teacher && <small>{r.teacher}</small>}</td>
                    <td data-label="Learners" className="ss-num">{r.learners}</td>
                    <td data-label="Mean">
                      {r.hasMeans
                        ? <div className="ao-meancell"><div className="ss-bar sm" aria-hidden="true"><i className={`ao-b-${barTone(r.mean)}`} style={{ width: `${r.mean}%` }} /></div><b>{f1(r.mean)}%</b></div>
                        : <span className="ss-muted">No marks yet</span>}
                    </td>
                    <td data-label="Change" className="ss-num">{r.hasMeans ? <Delta v={r.change} /> : "–"}</td>
                    <td data-label="Pass rate" className="ss-num">{r.stats ? `${Math.round(r.pass)}%` : "–"}</td>
                    <td data-label="Attendance" className={`ss-num${r.attendance !== null && r.attendance < 90 ? " ao-low" : ""}`}>{r.attendance === null ? "–" : `${f1(r.attendance)}%`}</td>
                    <td data-label="Marks in">
                      {r.offered === 0
                        ? <span className="ss-muted">No subjects</span>
                        : r.done === r.offered
                          ? <span className="ss-tag ok">Complete</span>
                          : <span className="ss-tag warn">{r.done}/{r.offered} subjects</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      {/* ── Marks submission ── */}
      <Panel id="ao-marks" title="Marks submission" aside={<span className="ss-muted">{k.outstanding === 0 ? "Every set is in" : `${k.outstanding} outstanding`}</span>}>
        <div className="ao-pad ao-marks">
          <div className="ao-depts">
            <h4 className="ss-h4">By department</h4>
            {depts.length === 0 && <p className="ss-empty">No subjects are assigned to these classes yet.</p>}
            {depts.map((d) => (
              <div key={d.name} className="ao-dept">
                <div className="ao-dept-top"><span>{d.name}</span><b>{d.done}/{d.total}</b></div>
                <div className="ss-bar" aria-hidden="true"><i className={d.pct === 100 ? "gold" : ""} style={{ width: `${d.pct}%` }} /></div>
              </div>
            ))}
          </div>
          <div className="ao-out">
            <h4 className="ss-h4">Still to enter</h4>
            {outstanding.length === 0 ? (
              <p className="ss-empty">Nothing outstanding. Results can be finalised.</p>
            ) : (
              <>
                <div className="ss-chips">
                  {outstanding.slice(0, 8).map((o) => <span key={o.cls + o.subject} className="ss-tag warn">{o.subject} · {o.cls}</span>)}
                  {outstanding.length > 8 && <span className="ss-tag muted">+{outstanding.length - 8} more</span>}
                </div>
                <p className="ss-note">Results can be released once every set is in.</p>
              </>
            )}
            {onNavigate && <button type="button" className="ss-btn ss-btn-primary ss-btn-sm ao-noprint ao-go" onClick={() => onNavigate("results")}>Open results <Icon name="arrow" size={14} /></button>}
          </div>
        </div>
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Default export: the page inside the shared HOI sidebar and header  */
/* ------------------------------------------------------------------ */

function AcademicOverview({ onNavigate }: Props) {
  const navigate = useNavigate();
  const go = onNavigate ?? (() => navigate("/Results/View/Results"));
  return (
    <Shell title="Academic Overview">
      <AcademicOverviewContent onNavigate={go} />
    </Shell>
  );
}

export default AcademicOverview;

/** Optional: use as the element for routes whose pages are not built yet. */
export function ComingSoon() {
  const { pathname } = useLocation();
  return (
    <Shell title="Coming soon">
      <div style={{ maxWidth: 520, margin: "10vh auto", textAlign: "center" }}>
        <h2>This page is not built yet</h2>
        <p style={{ color: "var(--ss-muted)" }}>The link works. Replace this route with the real page when it is ready.</p>
        <code>{pathname}</code>
      </div>
    </Shell>
  );
}