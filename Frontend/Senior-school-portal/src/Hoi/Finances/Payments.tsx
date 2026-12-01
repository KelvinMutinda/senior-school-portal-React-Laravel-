import { Fragment, useState } from "react";
import { DashboardLayout } from "../../Hoi/HoiDashboard";
import { getUser } from "../../api/authApi";


/* Payments and receipts: every learner account, filtered by balance and payment records. */

export interface Payment {
  receipt: string;
  date: string; // YYYY-MM-DD
  method: "Cash" | "Bank deposit" | "Mobile money";
  reference: string;
  amount: number;
}

export interface LearnerAccount {
  admNo: string;
  name: string;
  grade: string;
  stream: string;
  billed: number;
  payments: Payment[];
}

/* Sample data: replace with your API results. */
const SAMPLE: LearnerAccount[] = [
  { admNo: "1021", name: "Achieng Otieno", grade: "Grade 10", stream: "A", billed: 52000, payments: [
    { receipt: "RC-20944", date: "2026-11-30", method: "Mobile money", reference: "TKQ4X1", amount: 18500 },
    { receipt: "RC-20511", date: "2026-09-04", method: "Bank deposit", reference: "SLP-8812", amount: 20000 },
  ] },
  { admNo: "1022", name: "Brian Kiptoo", grade: "Grade 10", stream: "B", billed: 52000, payments: [
    { receipt: "RC-20943", date: "2026-11-30", method: "Bank deposit", reference: "SLP-9034", amount: 52000 },
  ] },
  { admNo: "1051", name: "Grace Akinyi", grade: "Grade 11", stream: "A", billed: 54500, payments: [
    { receipt: "RC-20942", date: "2026-11-29", method: "Cash", reference: "", amount: 6000 },
  ] },
  { admNo: "1063", name: "Daniel Njoroge", grade: "Grade 11", stream: "A", billed: 54500, payments: [] },
  { admNo: "0981", name: "Kevin Omondi", grade: "Grade 12", stream: "A", billed: 57000, payments: [
    { receipt: "RC-20941", date: "2026-11-29", method: "Mobile money", reference: "TKP9M3", amount: 22000 },
    { receipt: "RC-20102", date: "2026-05-12", method: "Bank deposit", reference: "SLP-7120", amount: 35000 },
  ] },
  { admNo: "0982", name: "Lucy Nyambura", grade: "Grade 12", stream: "B", billed: 57000, payments: [
    { receipt: "RC-20940", date: "2026-11-29", method: "Bank deposit", reference: "SLP-9011", amount: 31500 },
  ] },
];

type Filter = "all" | "balance" | "records" | "none" | "cleared";

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;
const paidOf = (a: LearnerAccount) => a.payments.reduce((s, p) => s + p.amount, 0);
const balanceOf = (a: LearnerAccount) => a.billed - paidOf(a);

const FILTERS: { key: Filter; label: string; test: (a: LearnerAccount) => boolean }[] = [
  { key: "all", label: "All learners", test: () => true },
  { key: "balance", label: "With balance", test: (a) => balanceOf(a) > 0 },
  { key: "records", label: "With payment records", test: (a) => a.payments.length > 0 },
  { key: "none", label: "No payments yet", test: (a) => a.payments.length === 0 },
  { key: "cleared", label: "Cleared", test: (a) => balanceOf(a) <= 0 },
];

/* Quotes each cell and stops spreadsheet programs running text as a formula. */
const csvCell = (v: string | number) => {
  const s = String(v);
  const safe = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

function exportCsv(rows: LearnerAccount[]) {
  const lines = [
    ["Adm No", "Name", "Grade", "Stream", "Billed", "Paid", "Balance"],
    ...rows.map((a) => [a.admNo, a.name, a.grade, a.stream, a.billed, paidOf(a), balanceOf(a)]),
  ];
  const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "learner-balances.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function Payments({ accounts = SAMPLE }: { accounts?: LearnerAccount[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [sort, setSort] = useState<"balance" | "name">("balance");
  const [openAdm, setOpenAdm] = useState<string | null>(null);

  const grades = [...new Set(accounts.map((a) => a.grade))].sort();
  const q = search.trim().toLowerCase();

  // Search and grade apply first, so the counts on the filter buttons match the table.
  const scoped = accounts.filter(
    (a) =>
      (!grade || a.grade === grade) &&
      (!q || [a.name, a.admNo, ...a.payments.flatMap((p) => [p.receipt, p.reference])].some((v) => v.toLowerCase().includes(q))),
  );
  const rows = scoped
    .filter(FILTERS.find((f) => f.key === filter)!.test)
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : balanceOf(b) - balanceOf(a)));

  const totals = [
    { label: "Billed", value: rows.reduce((s, a) => s + a.billed, 0) },
    { label: "Paid", value: rows.reduce((s, a) => s + paidOf(a), 0) },
    { label: "Outstanding", value: rows.reduce((s, a) => s + Math.max(0, balanceOf(a)), 0) },
  ];

  const user = { name: getUser()?.name || "Finance Officer", roleLabel: "Finance" };

  return (
    <DashboardLayout role="FINANCE" user={user} title="Payments and Receipts">
      <section className="py-totals" aria-label="Totals for the learners shown">
        {totals.map((t) => (
          <div className="ss-card py-total" key={t.label}>
            <small>{t.label}</small>
            <b>{kes(t.value)}</b>
          </div>
        ))}
      </section>

      <div className="py-chips" role="group" aria-label="Filter learners">
        {FILTERS.map((f) => (
          <button type="button" key={f.key} className={`ss-btn ss-btn-sm ${filter === f.key ? "ss-btn-primary" : ""}`}
            aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label} ({scoped.filter(f.test).length})
          </button>
        ))}
      </div>

      <div className="py-tools">
        <label className="ss-lab py-search">Search
          <input className="ss-input" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, admission no, receipt or reference" />
        </label>
        <label className="ss-lab">Grade
          <select className="ss-input" value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">All grades</option>
            {grades.map((g) => <option key={g}>{g}</option>)}
          </select>
        </label>
        <label className="ss-lab">Sort by
          <select className="ss-input" value={sort} onChange={(e) => setSort(e.target.value as "balance" | "name")}>
            <option value="balance">Highest balance</option>
            <option value="name">Name</option>
          </select>
        </label>
        <button type="button" className="ss-btn" onClick={() => exportCsv(rows)} disabled={rows.length === 0}>
          Export CSV
        </button>
      </div>

      <article className="ss-card ss-panel py-scroll">
        {rows.length === 0 ? (
          <p className="ss-empty">No learners match these filters.</p>
        ) : (
          <table className="ss-table">
            <thead>
              <tr>
                <th>Learner</th><th>Class</th><th className="py-num">Billed</th><th className="py-num">Paid</th>
                <th className="py-num">Balance</th><th>Status</th><th>Records</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const balance = balanceOf(a);
                const open = openAdm === a.admNo;
                const [label, tone] = balance < 0 ? ["Overpaid", "ok"] : balance === 0 ? ["Cleared", "ok"]
                  : a.payments.length ? ["Partly paid", "warn"] : ["Unpaid", "warn"];
                return (
                  <Fragment key={a.admNo}>
                    <tr>
                      <td><strong>{a.name}</strong><br /><small>Adm. {a.admNo}</small></td>
                      <td>{a.grade} {a.stream}</td>
                      <td className="py-num">{kes(a.billed)}</td>
                      <td className="py-num">{kes(paidOf(a))}</td>
                      <td className="py-num"><strong>{kes(balance)}</strong></td>
                      <td><span className={`ss-tag ${tone}`}>{label}</span></td>
                      <td>
                        {a.payments.length ? (
                          <button type="button" className="ss-link-btn" aria-expanded={open}
                            onClick={() => setOpenAdm(open ? null : a.admNo)}>
                            {open ? "Hide" : `View (${a.payments.length})`}
                          </button>
                        ) : <small>None</small>}
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={7} className="py-history">
                          <table className="ss-table">
                            <thead>
                              <tr><th>Receipt</th><th>Date</th><th>Method</th><th>Reference</th><th className="py-num">Amount</th></tr>
                            </thead>
                            <tbody>
                              {a.payments.map((p) => (
                                <tr key={p.receipt}>
                                  <td>{p.receipt}</td><td>{p.date}</td><td>{p.method}</td><td>{p.reference || "-"}</td>
                                  <td className="py-num">{kes(p.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </article>
    </DashboardLayout>
  );
}

export default Payments;