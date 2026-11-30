import { useEffect, useMemo, useState } from "react";
import { LearnerShell } from "./LearnerDashboard";
import type { LearnerDashboardData } from "./LearnerDashboard";
import { fetchLearnerResults, groupByTerm } from "./learnerResults";
import type { ExamResult, LearnerResults } from "./learnerResults";
import { saveTranscriptPdf } from "./learnerTranscriptPdf";




export interface AcademicResultsProps {
  /** Defaults to the real API call. Pass your own in tests. */
  loadResults?: () => Promise<LearnerResults>;
  learner?: LearnerDashboardData["learner"];
  unread?: number;
  logoSrc?: string;
  schoolName?: string;
}

/* ------------------------------------------------------------------ */
/* Helpers (exported so they can be unit tested)                       */
/* ------------------------------------------------------------------ */

export const fmt = (n: number | null | undefined) => (typeof n === "number" ? n.toFixed(1) : "–");

export function ordinal(n: number | null): string {
  if (n === null) return "–";
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
}

const levelClass = (level: string | null) => (level ? `ar2-lv ar2-lv-${level.toLowerCase()}` : "ar2-lv");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/* ------------------------------------------------------------------ */
/* One exam table                                                      */
/* ------------------------------------------------------------------ */

function ExamTable({ exam, current }: { exam: ExamResult; current: boolean }) {
  return (
    <article className="ar2-exam" aria-label={exam.name}>
      <header>
        <div>
          <h4>
            {exam.name}
            {current ? <span className="ar2-badge">Latest</span> : null}
          </h4>
          <p>
            {[fmtDate(exam.date), exam.className].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="ar2-mean">
          <b>{fmt(exam.mean)}%</b>
          <span className={levelClass(exam.level)}>{exam.code ?? "–"}</span>
        </div>
      </header>

      <div className="ar2-scroll">
        <table className="ar2-table">
          <thead>
            <tr>
              <th scope="col">Subject</th>
              <th scope="col" className="ar2-r">Marks</th>
              <th scope="col" className="ar2-r">Score %</th>
              <th scope="col" className="ar2-c">Grade</th>
              <th scope="col">Level</th>
              <th scope="col" className="ar2-r">Stream avg</th>
            </tr>
          </thead>
          <tbody>
            {exam.scores.map((s) => (
              <tr key={s.subject}>
                <td>{s.subject}</td>
                <td className="ar2-r">{s.absent ? "ABS" : s.raw === null ? "–" : `${s.raw} / ${s.max}`}</td>
                <td className="ar2-r"><strong>{fmt(s.score)}</strong></td>
                <td className="ar2-c"><span className={levelClass(s.level)}>{s.code ?? "–"}</span></td>
                <td>{s.level ?? "–"}</td>
                <td className="ar2-r">{fmt(s.stream)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Mean score</td>
              <td className="ar2-r">{fmt(exam.mean)}</td>
              <td className="ar2-c"><span className={levelClass(exam.level)}>{exam.code ?? "–"}</span></td>
              <td colSpan={2}>{exam.level ?? "–"}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="ar2-pos">
        Total points <b>{exam.points}</b>
        <span>·</span> Stream position <b>{ordinal(exam.streamPosition)}</b> of {exam.streamSize}
        <span>·</span> Grade position <b>{ordinal(exam.gradePosition)}</b> of {exam.gradeSize}
      </p>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function AcademicResults({ loadResults = () => fetchLearnerResults(), learner, unread, logoSrc, schoolName = "Senior School" }: AcademicResultsProps) {
  const [data, setData] = useState<LearnerResults | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [error, setError] = useState<{ message: string; status?: number }>({ message: "" });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    loadResults()
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const err = e as { message?: string; status?: number };
        setError({ message: err?.message || "Could not load your results.", status: err?.status });
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
    // read once per attempt so an inline loadResults does not refetch on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const groups = useMemo(() => groupByTerm(data?.exams ?? []), [data]);
  const latest = data?.exams[0] ?? null;
  const before = data?.exams[1] ?? null;
  const change = latest && before && latest.mean !== null && before.mean !== null ? Math.round((latest.mean - before.mean) * 10) / 10 : null;

  const isOpen = (key: string, i: number) => open[key] ?? i === 0;

  const download = async (which: "all" | string) => {
    if (!data) return;
    const list = which === "all" ? groups : groups.filter((g) => g.key === which);
    setBusy(true);
    setDownloadError("");
    try {
      await saveTranscriptPdf({
        learner: data.learner,
        groups: list,
        schoolName,
        title: which === "all" ? "Academic transcript" : `Term results · ${list[0]?.year} ${list[0]?.term}`,
        filename: which === "all" ? `transcript-${slug(data.learner.admNo)}.pdf` : `results-${slug(which)}-${slug(data.learner.admNo)}.pdf`,
      });
    } catch {
      setDownloadError("The PDF could not be created. Check that jspdf and jspdf-autotable are installed, then try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <LearnerShell page="academic-transcript" learner={learner} unread={unread} logoSrc={logoSrc}>
      <div className="ar2">
        <header className="ar2-top">
          <div>
            <h2>Academic results</h2>
            {data ? (
              <p>
                {data.learner.name} · Adm. {data.learner.admNo}
                {data.learner.className ? ` · ${data.learner.className}` : ""}
              </p>
            ) : null}
          </div>
          <button type="button" className="ss-btn ss-btn-primary" onClick={() => download("all")} disabled={status !== "ready" || !groups.length || busy}>
            {busy ? "Preparing…" : "Download transcript (PDF)"}
          </button>
        </header>

        {downloadError ? <p className="ar2-alert" role="alert">{downloadError}</p> : null}

        <p role="status" className="ss-sr">{status === "loading" ? "Loading your results" : ""}</p>

        {status === "loading" ? (
          <div className="ar2-skel" aria-hidden="true"><i /><i /><i /></div>
        ) : null}

        {status === "error" ? (
          <div className="ar2-alert" role="alert">
            <strong>{error.message}</strong>
            {error.status === 401 ? (
              <a className="ss-btn ss-btn-sm" href="/auth/Login">Sign in</a>
            ) : (
              <button type="button" className="ss-btn ss-btn-sm" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            )}
          </div>
        ) : null}

        {status === "ready" && !groups.length ? (
          <p className="ar2-empty">Your exam results will appear here once your teachers have published them.</p>
        ) : null}

        {status === "ready" && latest ? (
          <section className="ar2-latest" aria-label="Latest exam">
            <div><span>Latest exam</span><b>{latest.name}</b><small>{latest.year} · {latest.term}</small></div>
            <div><span>Mean score</span><b>{fmt(latest.mean)}%</b><small>{latest.level ?? "–"}{change !== null ? ` · ${change > 0 ? "+" : ""}${change} pts since ${before?.name}` : ""}</small></div>
            <div><span>Grade</span><b>{latest.code ?? "–"}</b><small>{latest.points} points</small></div>
            <div><span>Stream position</span><b>{ordinal(latest.streamPosition)}</b><small>of {latest.streamSize}</small></div>
            <div><span>Grade position</span><b>{ordinal(latest.gradePosition)}</b><small>of {latest.gradeSize}</small></div>
          </section>
        ) : null}

        {status === "ready"
          ? groups.map((g, i) => {
              const bodyId = `ar2-term-${slug(g.key)}`;
              const expanded = isOpen(g.key, i);
              return (
                <section key={g.key} className="ar2-term">
                  <div className="ar2-term-bar">
                    <button type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setOpen((o) => ({ ...o, [g.key]: !expanded }))}>
                      <span aria-hidden="true" className={expanded ? "ar2-chev is-open" : "ar2-chev"}>›</span>
                      <strong>{g.year} · {g.term}</strong>
                      <small>{g.exams.length} {g.exams.length === 1 ? "exam" : "exams"}{g.mean !== null ? ` · term mean ${fmt(g.mean)}%` : ""}</small>
                    </button>
                    <button type="button" className="ss-link-btn" onClick={() => download(g.key)} disabled={busy}>
                      Download term (PDF)
                    </button>
                  </div>
                  {expanded ? (
                    <div id={bodyId} className="ar2-term-body">
                      {g.exams.map((e) => (
                        <ExamTable key={e.id} exam={e} current={latest?.id === e.id} />
                      ))}
                    </div>
                  ) : null}
                </section>
              );
            })
          : null}

        {status === "ready" && groups.length ? (
          <p className="ar2-key">EE Exceeding expectation · ME Meeting expectation · AE Approaching expectation · BE Below expectation. Scores are percentages. Only published results are shown.</p>
        ) : null}
      </div>
    </LearnerShell>
  );
}