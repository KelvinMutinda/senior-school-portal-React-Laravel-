import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import RoleLayout from "../components/RoleLayout";
import { apiUrl, authHeaders, getUser } from "../api/authApi";


export type SubjectStatus = "active" | "pending" | "draft" | "archived";
export type SubjectKind = "core" | "elective";
export type SubmitMode = "draft" | "submit";

interface Option {
  id: string;
  name: string;
}

interface SubjectRow {
  id: string;
  name: string;
  code: string;
  shortName: string;
  kind: SubjectKind;
  status: SubjectStatus;
  departmentId: string;
  department: string;
  description: string;
  levels: string[];
  terms: string[];
  streams: string[];
  lessonsPerWeek: number | null;
  doubleLessons: boolean;
  teacherIds: string[];
  leadTeacherId: string;
  pathwayIds: string[];
  gradeScaleId: string;
  weights: { cat: number; project: number; exam: number };
  aiEnabled: boolean;
  aiPauseDuringExams: boolean;
  effectiveTerm: string;
  approverNote: string;
}

interface PageData {
  academicYear: string;
  subjects: SubjectRow[];
  departments: Option[];
  pathways: Option[];
  teachers: (Option & { department: string })[];
  gradeScales: Option[];
  levels: string[];
  streams: string[];
  terms: string[];
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method,
    headers: { ...authHeaders(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const first = json?.errors ? Object.values(json.errors as Record<string, string[]>)[0]?.[0] : null;
    throw new Error(first ?? json?.message ?? `The server responded with ${res.status}.`);
  }
  return json as T;
}

interface FormState {
  name: string;
  code: string;
  shortName: string;
  departmentId: string;
  kind: "" | SubjectKind;
  pathwayIds: string[];
  description: string;
  terms: string[];
  levels: string[];
  streams: string[];
  lessonsPerWeek: string;
  doubleLessons: boolean;
  teacherIds: string[];
  leadTeacherId: string;
  gradeScaleId: string;
  cat: string;
  project: string;
  exam: string;
  aiEnabled: boolean;
  aiPauseDuringExams: boolean;
  effectiveTerm: string;
  approverNote: string;
}

type Errors = Partial<Record<keyof FormState | "weights" | "form", string>>;

const emptyForm = (terms: string[]): FormState => ({
  name: "",
  code: "",
  shortName: "",
  departmentId: "",
  kind: "",
  pathwayIds: [],
  description: "",
  terms: [...terms],
  levels: [],
  streams: [],
  lessonsPerWeek: "4",
  doubleLessons: false,
  teacherIds: [],
  leadTeacherId: "",
  gradeScaleId: "",
  cat: "30",
  project: "0",
  exam: "70",
  aiEnabled: true,
  aiPauseDuringExams: true,
  effectiveTerm: "",
  approverNote: "",
});

/** Order in which errors are focused. */
const FOCUS_ORDER: (keyof Errors)[] = [
  "name",
  "code",
  "departmentId",
  "kind",
  "levels",
  "terms",
  "lessonsPerWeek",
  "teacherIds",
  "leadTeacherId",
  "gradeScaleId",
  "weights",
  "effectiveTerm",
];

const FIELD_ID: Record<string, string> = {
  name: "sub-name",
  code: "sub-code",
  departmentId: "sub-departmentId",
  kind: "sub-kind",
  levels: "sub-levels",
  terms: "sub-terms",
  lessonsPerWeek: "sub-lessonsPerWeek",
  teacherIds: "sub-teacherIds",
  leadTeacherId: "sub-leadTeacherId",
  gradeScaleId: "sub-gradeScaleId",
  weights: "sub-cat",
  effectiveTerm: "sub-effectiveTerm",
};

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

function weightTotal(f: FormState) {
  return [f.cat, f.project, f.exam].reduce((sum, v) => sum + (Number.isFinite(num(v)) ? num(v) : 0), 0);
}

function validate(f: FormState, existing: SubjectRow[], mode: SubmitMode): Errors {
  const e: Errors = {};
  const name = f.name.trim();
  const code = f.code.trim().toUpperCase();

  if (!name) {
    e.name = "Enter the subject name.";
  } else {
    const dup = existing.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (dup) e.name = dup.status === "archived" ? "This subject exists but is archived. Restore it from the list instead." : "A subject with this name already exists.";
  }

  if (!code) {
    e.code = "Enter a subject code.";
  } else if (!/^[A-Z0-9-]{2,10}$/.test(code)) {
    e.code = "Use 2 to 10 letters, numbers or hyphens, with no spaces.";
  } else if (existing.some((s) => s.code.toUpperCase() === code)) {
    e.code = "This code is already used by another subject.";
  }

  if (mode === "draft") return e;

  if (!f.departmentId) e.departmentId = "Choose the department that owns this subject.";
  if (!f.kind) e.kind = "Choose whether the subject is core or elective.";
  if (f.levels.length === 0) e.levels = "Choose at least one class level.";
  if (f.terms.length === 0) e.terms = "Choose at least one term.";

  const lessons = num(f.lessonsPerWeek);
  if (!Number.isInteger(lessons) || lessons < 1 || lessons > 12) e.lessonsPerWeek = "Enter a whole number from 1 to 12.";

  if (f.teacherIds.length === 0) e.teacherIds = "Choose at least one subject teacher.";
  if (!f.leadTeacherId) e.leadTeacherId = "Choose a lead teacher from the teachers selected above.";
  else if (!f.teacherIds.includes(f.leadTeacherId)) e.leadTeacherId = "The lead teacher must be one of the selected teachers.";

  if (!f.gradeScaleId) e.gradeScaleId = "Choose a grade scale.";

  const parts = [num(f.cat), num(f.project), num(f.exam)];
  if (parts.some((p) => !Number.isFinite(p) || p < 0 || p > 100)) e.weights = "Each weight must be a number from 0 to 100.";
  else if (weightTotal(f) !== 100) e.weights = "The weights must add up to 100%.";

  if (!f.effectiveTerm) e.effectiveTerm = "Choose the term this subject starts in.";

  return e;
}


function Field({
  fid,
  label,
  optional,
  hint,
  error,
  span,
  children,
}: {
  fid: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string;
  span?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`rl-field${span ? " rl-span-all" : ""}`}>
      <label htmlFor={fid}>
        {label}
        {optional ? " (optional)" : ""}
      </label>
      {children}
      {hint && !error ? <small>{hint}</small> : null}
      {error ? (
        <span id={`${fid}-err`} className="rl-err">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function CheckGroup({
  fid,
  legend,
  options,
  value,
  onToggle,
  error,
}: {
  fid: string;
  legend: string;
  options: { value: string; label: string }[];
  value: string[];
  onToggle: (v: string) => void;
  error?: string;
}) {
  return (
    <fieldset id={fid} className="rl-subjects" tabIndex={-1} data-invalid={error ? "true" : undefined} aria-describedby={error ? `${fid}-err` : undefined}>
      <legend>{legend}</legend>
      <div className="rl-checks">
        {options.map((o) => (
          <label className="rl-check" key={o.value}>
            <input type="checkbox" checked={value.includes(o.value)} onChange={() => onToggle(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {error ? (
        <span id={`${fid}-err`} className="rl-err" style={{ marginTop: 10 }}>
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}

const STATUS_LABEL: Record<SubjectStatus, string> = {
  active: "Active",
  pending: "Pending approval",
  draft: "Draft",
  archived: "Archived",
};

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);



const toForm = (s: SubjectRow): FormState => ({
  name: s.name,
  code: s.code,
  shortName: s.shortName,
  departmentId: s.departmentId,
  kind: s.kind,
  pathwayIds: s.pathwayIds,
  description: s.description,
  terms: s.terms,
  levels: s.levels,
  streams: s.streams,
  lessonsPerWeek: String(s.lessonsPerWeek ?? 4),
  doubleLessons: s.doubleLessons,
  teacherIds: s.teacherIds,
  leadTeacherId: s.leadTeacherId,
  gradeScaleId: s.gradeScaleId,
  cat: String(s.weights.cat),
  project: String(s.weights.project),
  exam: String(s.weights.exam),
  aiEnabled: s.aiEnabled,
  aiPauseDuringExams: s.aiPauseDuringExams,
  effectiveTerm: s.effectiveTerm,
  approverNote: s.approverNote,
});

const EMPTY: PageData = {
  academicYear: "", subjects: [], departments: [], pathways: [], teachers: [], gradeScales: [], levels: [], streams: [], terms: [],
};

export default function AddSubject() {
  const submitterRole = getUser()?.role === "DEPUTY" ? "deputy" : "hoi";

  const [data, setData] = useState<PageData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>(() => emptyForm([]));
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | SubjectStatus>("all");

  const { academicYear, departments, pathways, teachers, gradeScales, levels, streams, terms } = data;
  const existing = data.subjects;
  const editing = existing.find((s) => s.id === editingId);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setData(await api<PageData>("/manage/subjects"));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load subjects.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* A new subject starts with every term ticked. */
  useEffect(() => {
    if (terms.length) setForm((f) => (f.terms.length || f.name ? f : { ...f, terms: [...terms] }));
  }, [terms]);

  const clearForm = () => {
    setEditingId(null);
    setForm(emptyForm(terms));
    setErrors({});
  };

  const startEdit = (s: SubjectRow) => {
    setEditingId(s.id);
    setForm(toForm(s));
    setErrors({});
    setBanner(null);
    requestAnimationFrame(() => document.getElementById("sub-name")?.focus());
  };

  const changeStatus = async (s: SubjectRow, status: "active" | "archived", question: string) => {
    if (!window.confirm(question)) return;
    setBanner(null);
    setLoadError("");
    try {
      await api(`/manage/subjects/${s.id}/status`, "POST", { status });
      if (editingId === s.id) clearForm();
      await load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "The change could not be saved.");
    }
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  /* Props for an input so errors are announced and styled. */
  const a = (key: keyof FormState) => ({
    id: `sub-${key}`,
    "aria-invalid": errors[key] ? (true as const) : undefined,
    "aria-describedby": errors[key] ? `sub-${key}-err` : undefined,
  });

  /* ----- list of subjects already in the school ----- */

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return existing.filter((s) => {
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) || s.department.toLowerCase().includes(q);
    });
  }, [existing, query, statusFilter]);

  const counts = useMemo(() => {
    const live = existing.filter((s) => s.status === "active");
    return {
      total: live.length,
      core: live.filter((s) => s.kind === "core").length,
      elective: live.filter((s) => s.kind === "elective").length,
      pending: existing.filter((s) => s.status === "pending").length,
    };
  }, [existing]);

  /* ----- teacher helpers ----- */

  const selectedTeachers = teachers.filter((t) => form.teacherIds.includes(t.id));

  const toggleTeacher = (id: string) => {
    setForm((f) => {
      const teacherIds = toggle(f.teacherIds, id);
      return { ...f, teacherIds, leadTeacherId: teacherIds.includes(f.leadTeacherId) ? f.leadTeacherId : "" };
    });
  };

  /* ----- submit ----- */

  const total = weightTotal(form);

  const run = async (mode: SubmitMode) => {
    setBanner(null);
    const errs = validate(form, existing.filter((s) => s.id !== editingId), mode);
    setErrors(errs);

    const first = FOCUS_ORDER.find((k) => errs[k]);
    if (first) {
      requestAnimationFrame(() => document.getElementById(FIELD_ID[first as string])?.focus());
      return;
    }

    const { cat, project, exam, ...rest } = form;
    const payload = {
      ...rest,
      mode,
      name: form.name.trim(),
      code: form.code.trim().toUpperCase(),
      kind: form.kind || null,
      departmentId: form.departmentId || null,
      leadTeacherId: form.leadTeacherId || null,
      gradeScaleId: form.gradeScaleId || null,
      lessonsPerWeek: form.lessonsPerWeek ? Number(form.lessonsPerWeek) : null,
      weights: { cat: num(cat) || 0, project: num(project) || 0, exam: num(exam) || 0 },
    };

    setBusy(true);
    try {
      if (editingId) await api(`/manage/subjects/${editingId}`, "PUT", payload);
      else await api("/manage/subjects", "POST", payload);

      const subject = `“${payload.name}”`;
      if (mode === "draft") setBanner(`${subject} was saved as a draft.`);
      else if (submitterRole === "hoi") setBanner(`${subject} was saved and is active.`);
      else setBanner(`${subject} was sent to the Head of Institution for approval.`);

      clearForm();
      await load();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setErrors({ form: e instanceof Error ? e.message : "The subject could not be saved." });
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void run("submit");
  };

  const submitLabel = submitterRole === "deputy" ? "Submit for approval" : editing ? "Save changes" : "Add subject";

  const content = (
    <div className="rl-page">
      <header className="rl-head">
        <h1>{editing ? `Edit ${editing.name}` : "Add a subject"}</h1>
        <p>
          Add a subject to the school, choose where it is taught and who teaches it, and set how it is assessed. Subjects are archived, never
          deleted, so past marks and report cards stay intact.
        </p>
      </header>

      {loading ? <p role="status">Loading subjects…</p> : null}
      {loadError ? (
        <p className="rl-err" role="alert">
          {loadError} <button type="button" className="rl-btn rl-btn-sm" onClick={() => void load()}>Retry</button>
        </p>
      ) : null}

      {banner ? (
        <div className="rl-ok" role="status">
          {banner}
        </div>
      ) : null}

      {/* ---------- Subjects already in the school ---------- */}
      <section className="rl-card rl-card--plain" aria-labelledby="subjects-title">
        <h2 id="subjects-title">
          Subjects in the school
          <span className="rl-opt">Academic year {academicYear}</span>
        </h2>

        <ul className="rl-stats" aria-label="Subject totals">
          <li>
            <b>{counts.total}</b>Offered
          </li>
          <li>
            <b>{counts.core}</b>Core
          </li>
          <li>
            <b>{counts.elective}</b>Elective
          </li>
          <li>
            <b>{counts.pending}</b>Awaiting approval
          </li>
        </ul>

        <div className="rl-toolbar">
          <div className="rl-field">
            <label htmlFor="subject-search">Search subjects</label>
            <input id="subject-search" type="search" placeholder="Name, code or department" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="rl-field">
            <label htmlFor="subject-status">Status</label>
            <select id="subject-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | SubjectStatus)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending approval</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        </div>

        <div className="rl-table-wrap" tabIndex={0} role="region" aria-label="Subjects in the school">
          <table className="rl-table">
            <thead>
              <tr>
                <th scope="col">Subject</th>
                <th scope="col">Type</th>
                <th scope="col">Grades</th>
                <th scope="col" className="rl-num">
                  Teachers
                </th>
                <th scope="col" className="rl-num">
                  Lessons per week
                </th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span style={{ position: "absolute", left: -9999 }}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={7} className="rl-empty">
                    No subjects match your search.
                  </td>
                </tr>
              ) : (
                visible.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                      <small>
                        {s.code} · {s.department || "No department"}
                      </small>
                    </td>
                    <td>{s.kind === "core" ? "Core" : "Elective"}</td>
                    <td>{s.levels.map((l) => l.replace(/^Grade /, "")).join(", ") || "–"}</td>
                    <td className="rl-num">{s.teacherIds.length}</td>
                    <td className="rl-num">{s.lessonsPerWeek ?? "–"}</td>
                    <td>
                      <span className={`rl-status ${s.status}`}>{STATUS_LABEL[s.status]}</span>
                    </td>
                    <td>
                      <div className="rl-row-actions">
                        {s.status !== "archived" && (submitterRole === "hoi" || s.status !== "active") ? (
                          <button type="button" className="rl-btn rl-btn-sm" onClick={() => startEdit(s)}>Edit</button>
                        ) : null}
                        {submitterRole === "hoi" && s.status === "pending" ? (
                          <button type="button" className="rl-btn rl-btn-sm" onClick={() => void changeStatus(s, "active", `Approve ${s.name}?`)}>Approve</button>
                        ) : null}
                        {submitterRole === "hoi" && s.status === "archived" ? (
                          <button type="button" className="rl-btn rl-btn-sm" onClick={() => void changeStatus(s, "active", `Restore ${s.name}?`)}>Restore</button>
                        ) : null}
                        {submitterRole === "hoi" && s.status !== "archived" ? (
                          <button type="button" className="rl-btn rl-btn-sm" onClick={() => void changeStatus(s, "archived", `Archive ${s.name}? Past marks stay on record.`)}>Archive</button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------- Add form ---------- */}
      <form onSubmit={onSubmit} noValidate aria-label="Add a subject">
        <section className="rl-card">
          <h2>Subject details</h2>
          <div className="rl-grid">
            <Field fid="sub-name" label="Subject name" error={errors.name}>
              <input {...a("name")} type="text" value={form.name} onChange={(e) => set("name", e.target.value)} autoComplete="off" />
            </Field>
            <Field fid="sub-code" label="Subject code" hint="For example MAT or CMP. Used on marks sheets and reports." error={errors.code}>
              <input
                {...a("code")}
                type="text"
                value={form.code}
                onChange={(e) => set("code", e.target.value.toUpperCase())}
                maxLength={10}
                autoComplete="off"
              />
            </Field>
            <Field fid="sub-shortName" label="Short name" optional hint="Shown on small screens and the timetable.">
              <input {...a("shortName")} type="text" value={form.shortName} onChange={(e) => set("shortName", e.target.value)} maxLength={12} />
            </Field>

            <Field fid="sub-departmentId" label="Department" error={errors.departmentId}>
              <select {...a("departmentId")} value={form.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
                <option value="">Select department</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field fid="sub-kind" label="Subject type" error={errors.kind}>
              <select {...a("kind")} value={form.kind} onChange={(e) => set("kind", e.target.value as FormState["kind"])}>
                <option value="">Select type</option>
                <option value="core">Core (every learner takes it)</option>
                <option value="elective">Elective (learners choose it)</option>
              </select>
            </Field>
            <Field fid="sub-description" label="Description" optional span>
              <textarea {...a("description")} value={form.description} onChange={(e) => set("description", e.target.value)} />
            </Field>
          </div>
          <CheckGroup
            fid="sub-pathwayIds"
            legend="Curriculum pathways (optional)"
            options={pathways.map((p) => ({ value: p.id, label: p.name }))}
            value={form.pathwayIds}
            onToggle={(v) => set("pathwayIds", toggle(form.pathwayIds, v))}
          />
        </section>

        <section className="rl-card">
          <h2>Where it is offered</h2>
          <div className="rl-grid">
            <Field fid="sub-academicYear" label="Academic year">
              <input id="sub-academicYear" type="text" value={academicYear} readOnly />
            </Field>
            <Field fid="sub-lessonsPerWeek" label="Lessons per week" hint="Used when the timetable is built." error={errors.lessonsPerWeek}>
              <input
                {...a("lessonsPerWeek")}
                type="number"
                inputMode="numeric"
                min={1}
                max={12}
                value={form.lessonsPerWeek}
                onChange={(e) => set("lessonsPerWeek", e.target.value)}
              />
            </Field>
          </div>

          <CheckGroup
            fid="sub-levels"
            legend="Class levels"
            options={levels.map((l) => ({ value: l, label: l }))}
            value={form.levels}
            onToggle={(v) => set("levels", toggle(form.levels, v))}
            error={errors.levels}
          />
          <CheckGroup
            fid="sub-terms"
            legend="Terms taught"
            options={terms.map((t) => ({ value: t, label: t }))}
            value={form.terms}
            onToggle={(v) => set("terms", toggle(form.terms, v))}
            error={errors.terms}
          />
          <CheckGroup
            fid="sub-streams"
            legend="Restrict to streams (leave all unticked to offer it in every stream)"
            options={streams.map((s) => ({ value: s, label: s }))}
            value={form.streams}
            onToggle={(v) => set("streams", toggle(form.streams, v))}
          />

          <label className="rl-check" style={{ marginTop: 20 }}>
            <input type="checkbox" checked={form.doubleLessons} onChange={(e) => set("doubleLessons", e.target.checked)} />
            <span>Allow double lessons (for practicals or long exercises)</span>
          </label>
        </section>

        <section className="rl-card">
          <h2>Teachers</h2>
          <p className="rl-note">
            Choose who can teach and mark this subject. You will assign each teacher to specific classes from Classes and Timetable once the
            subject is active.
          </p>
          <CheckGroup
            fid="sub-teacherIds"
            legend="Subject teachers"
            options={teachers.map((t) => ({ value: t.id, label: t.department ? `${t.name} · ${t.department}` : t.name }))}
            value={form.teacherIds}
            onToggle={toggleTeacher}
            error={errors.teacherIds}
          />
          <div className="rl-grid" style={{ marginTop: 20 }}>
            <Field fid="sub-leadTeacherId" label="Lead teacher" hint="Reviews marks entry for this subject." error={errors.leadTeacherId}>
              <select
                {...a("leadTeacherId")}
                value={form.leadTeacherId}
                onChange={(e) => set("leadTeacherId", e.target.value)}
                disabled={selectedTeachers.length === 0}
              >
                <option value="">{selectedTeachers.length === 0 ? "Select teachers first" : "Select lead teacher"}</option>
                {selectedTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </section>

        <section className="rl-card">
          <h2>Assessment and grading</h2>
          <p className="rl-note">Weights decide how each learner's term mark for this subject is calculated.</p>
          <div className="rl-grid">
            <Field fid="sub-gradeScaleId" label="Grade scale" error={errors.gradeScaleId}>
              <select {...a("gradeScaleId")} value={form.gradeScaleId} onChange={(e) => set("gradeScaleId", e.target.value)}>
                <option value="">Select grade scale</option>
                {gradeScales.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="rl-grid" style={{ marginTop: 20 }}>
            <Field fid="sub-cat" label="Continuous assessment (%)">
              <input
                {...a("cat")}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={form.cat}
                onChange={(e) => set("cat", e.target.value)}
                aria-invalid={errors.weights ? true : undefined}
                aria-describedby={errors.weights ? "sub-weights-err" : undefined}
              />
            </Field>
            <Field fid="sub-project" label="Project or practical (%)">
              <input {...a("project")} type="number" inputMode="numeric" min={0} max={100} value={form.project} onChange={(e) => set("project", e.target.value)} />
            </Field>
            <Field fid="sub-exam" label="End of term exam (%)">
              <input {...a("exam")} type="number" inputMode="numeric" min={0} max={100} value={form.exam} onChange={(e) => set("exam", e.target.value)} />
            </Field>
            <div className="rl-span-all">
              <p className={`rl-total${errors.weights || total !== 100 ? " is-bad" : ""}`} role="status">
                Total: {total}%{total === 100 ? "" : " (must be 100%)"}
              </p>
              {errors.weights ? (
                <span id="sub-weights-err" className="rl-err" style={{ marginTop: 6 }}>
                  {errors.weights}
                </span>
              ) : null}
            </div>
          </div>
        </section>

        <section className="rl-card">
          <h2>
            AI support
            <span className="rl-opt">Optional</span>
          </h2>
          <p className="rl-note">The Head of Institution can still switch any AI feature off for a class or the whole school from AI Controls.</p>
          <label className="rl-check">
            <input type="checkbox" checked={form.aiEnabled} onChange={(e) => set("aiEnabled", e.target.checked)} />
            <span>Allow the AI Tutor and material generation for this subject</span>
          </label>
          <label className="rl-check">
            <input type="checkbox" checked={form.aiPauseDuringExams} onChange={(e) => set("aiPauseDuringExams", e.target.checked)} disabled={!form.aiEnabled} />
            <span>Pause the AI Tutor for this subject during examinations</span>
          </label>
        </section>

        <section className="rl-card">
          <h2>Start and approval</h2>
          <p className="rl-note">
            {submitterRole === "hoi"
              ? "As Head of Institution, the subject becomes active from the term you choose. You can edit or archive it later."
              : "The Head of Institution approves new subjects. Until then the subject stays pending and is not visible to teachers or learners."}
          </p>
          <div className="rl-grid">
            <Field fid="sub-effectiveTerm" label="Starts in" error={errors.effectiveTerm}>
              <select {...a("effectiveTerm")} value={form.effectiveTerm} onChange={(e) => set("effectiveTerm", e.target.value)}>
                <option value="">Select term</option>
                {form.effectiveTerm && !terms.some((t) => `${t}, ${academicYear}` === form.effectiveTerm) ? (
                  <option value={form.effectiveTerm}>{form.effectiveTerm}</option>
                ) : null}
                {terms.map((t) => (
                  <option key={t} value={`${t}, ${academicYear}`}>
                    {t}, {academicYear}
                  </option>
                ))}
              </select>
            </Field>
            {submitterRole === "deputy" ? (
              <Field fid="sub-approverNote" label="Note for the approver" optional span>
                <textarea {...a("approverNote")} value={form.approverNote} onChange={(e) => set("approverNote", e.target.value)} />
              </Field>
            ) : null}
          </div>
        </section>

        <div className="rl-actions">
          {errors.form ? (
            <span className="rl-err" style={{ marginRight: "auto" }} role="alert">
              {errors.form}
            </span>
          ) : null}
          <button
            type="button"
            className="rl-btn"
            disabled={busy}
            onClick={() => {
              clearForm();
              setBanner(null);
            }}
          >
            {editing ? "Cancel editing" : "Clear form"}
          </button>
          {editing?.status !== "active" ? (
            <button type="button" className="rl-btn" disabled={busy} onClick={() => void run("draft")}>
              Save as draft
            </button>
          ) : null}
          <button type="submit" className="rl-btn rl-primary" disabled={busy || loading}>
            {busy ? "Saving…" : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );

  return (
    <RoleLayout title="Subjects" subtitle="Academics">
      {content}
    </RoleLayout>
  );
}