import type { jsPDF } from "jspdf";
import type { LearnerResults, TermGroup } from "./learnerResults";

/* src/Student/learnerTranscriptPdf.ts
   A4 portrait transcript: header, learner details, then each term (newest first) with one table
   per exam, the mean, total points and positions. The same file is used for the full transcript
   and for a single term. */

type RGB = [number, number, number];
const NAVY: RGB = [12, 31, 61];
const GOLD: RGB = [185, 142, 47];
const INK: RGB = [26, 36, 51];
const MUTED: RGB = [98, 112, 132];
const LINE: RGB = [226, 231, 239];
const SOFT: RGB = [244, 247, 251];
const BAND: RGB = [230, 237, 246];
const WHITE: RGB = [255, 255, 255];
const LEVEL: Record<string, RGB> = {
  Exceeding: [19, 108, 73],
  Meeting: [31, 79, 174],
  Approaching: [138, 98, 0],
  Below: [163, 50, 47],
};

const safe = (s: string) => s.replace(/→/g, ">").replace(/–/g, "-");
const f1 = (n: number | null | undefined) => (typeof n === "number" ? n.toFixed(1) : "-");
const fill = (d: jsPDF, c: RGB) => d.setFillColor(c[0], c[1], c[2]);
const ink = (d: jsPDF, c: RGB) => d.setTextColor(c[0], c[1], c[2]);

function ordinal(n: number | null): string {
  if (n === null) return "-";
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
}

function longDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
}

function finalY(doc: jsPDF, fallback: number): number {
  return (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? fallback;
}

export async function saveTranscriptPdf(o: {
  learner: LearnerResults["learner"];
  groups: TermGroup[];
  schoolName: string;
  title: string;
  filename: string;
}) {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210;
  const H = 297;
  const X = 14;
  const CW = W - 2 * X;

  /* Header */
  fill(doc, NAVY);
  doc.rect(0, 0, W, 28, "F");
  fill(doc, GOLD);
  doc.rect(0, 28, W, 1.2, "F");
  ink(doc, WHITE);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(safe(o.schoolName), X, 13);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(safe(o.title), X, 21);

  /* Learner panel */
  fill(doc, SOFT);
  doc.roundedRect(X, 36, CW, 22, 2.5, 2.5, "F");
  const field = (label: string, value: string, x: number, y: number) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    ink(doc, MUTED);
    doc.text(label, x, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    ink(doc, NAVY);
    doc.text(safe(value), x, y + 5);
  };
  field("Learner", o.learner.name, X + 6, 43);
  field("Admission number", o.learner.admNo, X + 6, 52);
  field("Class", o.learner.className ?? "-", X + 110, 43);
  field("Date issued", new Date().toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric" }), X + 110, 52);

  let y = 68;

  o.groups.forEach((g) => {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }

    /* Term band */
    fill(doc, BAND);
    doc.rect(X, y - 5.5, CW, 8.5, "F");
    ink(doc, NAVY);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.text(safe(`${g.year} · ${g.term}`), X + 3, y);
    if (g.mean !== null) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(`Term mean ${f1(g.mean)}%`, W - X - 3, y, { align: "right" });
    }
    y += 8;

    g.exams.forEach((e) => {
      if (y > 235) {
        doc.addPage();
        y = 18;
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      ink(doc, INK);
      doc.text(safe(e.name), X, y);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      ink(doc, MUTED);
      doc.text(safe([longDate(e.date), e.className].filter(Boolean).join(" · ")), W - X, y, { align: "right" });

      autoTable(doc, {
        startY: y + 2,
        margin: { left: X, right: X, top: 16, bottom: 18 },
        head: [["Subject", "Marks", "Score %", "Grade", "Level", "Stream avg"]],
        body: e.scores.map((s) => [
          safe(s.subject),
          s.absent ? "ABS" : s.raw === null ? "-" : `${s.raw} / ${s.max}`,
          f1(s.score),
          s.code ?? "-",
          s.level ?? "-",
          f1(s.stream),
        ]),
        foot: [["Mean score", "", f1(e.mean), e.code ?? "-", e.level ?? "-", ""]],
        showFoot: "lastPage",
        theme: "grid",
        styles: { fontSize: 9, cellPadding: 2.2, textColor: INK, lineColor: LINE, lineWidth: 0.12 },
        headStyles: { fillColor: NAVY, textColor: WHITE, fontStyle: "bold", lineColor: NAVY },
        footStyles: { fillColor: BAND, textColor: NAVY, fontStyle: "bold" },
        alternateRowStyles: { fillColor: SOFT },
        columnStyles: { 0: { fontStyle: "bold" }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "center" }, 5: { halign: "right" } },
        didParseCell: (d) => {
          if ((d.section === "body" || d.section === "foot") && d.column.index === 3) {
            const level = d.section === "body" ? e.scores[d.row.index]?.level : e.level;
            if (level && LEVEL[level]) {
              d.cell.styles.textColor = LEVEL[level];
              d.cell.styles.fontStyle = "bold";
            }
          }
        },
      });

      y = finalY(doc, y + 30) + 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      ink(doc, MUTED);
      doc.text(
        safe(`Total points ${e.points}   ·   Stream position ${ordinal(e.streamPosition)} of ${e.streamSize}   ·   Grade position ${ordinal(e.gradePosition)} of ${e.gradeSize}`),
        X,
        y,
      );
      y += 11;
    });

    y += 2;
  });

  /* Signatures */
  if (y > 240) {
    doc.addPage();
    y = 30;
  }
  y = Math.max(y + 8, 250);
  doc.setDrawColor(150, 160, 175);
  doc.setLineWidth(0.25);
  doc.line(X, y, X + 70, y);
  doc.line(W - X - 70, y, W - X, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  ink(doc, MUTED);
  doc.text("Class teacher", X, y + 5);
  doc.text("Head of Institution (sign and stamp)", W - X - 70, y + 5);

  /* Footer on every page */
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
    doc.setLineWidth(0.2);
    doc.line(X, H - 14, W - X, H - 14);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    ink(doc, MUTED);
    doc.text("EE Exceeding   ME Meeting   AE Approaching   BE Below expectation   |   Scores are percentages.", X, H - 9);
    doc.text(safe(`${o.learner.name} · Adm. ${o.learner.admNo}`), X, H - 5);
    doc.text(`Page ${i} of ${pages}`, W - X, H - 5, { align: "right" });
  }

  doc.save(o.filename);
}