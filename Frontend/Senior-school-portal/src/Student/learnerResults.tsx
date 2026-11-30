import { ApiError, apiUrl, authHeaders, clearSession } from "../api/authApi";

/* src/api/learnerResults.ts - mirrors the JSON from LearnerResultsController */

export type Level = "Exceeding" | "Meeting" | "Approaching" | "Below";

export interface SubjectScore {
  subject: string;
  score: number | null; // percentage; null when absent
  raw: number | null;
  max: number;
  absent: boolean;
  code: string | null; // EE1 ... BE2
  level: Level | null;
  points: number | null;
  stream: number | null; // stream average for the subject
  grade: number | null; // grade average for the subject
}

export interface ExamResult {
  id: string;
  name: string;
  year: string;
  term: string;
  date: string | null;
  className: string;
  mean: number | null;
  code: string | null;
  level: Level | null;
  points: number;
  streamPosition: number | null;
  streamSize: number;
  gradePosition: number | null;
  gradeSize: number;
  scores: SubjectScore[];
}

export interface LearnerResults {
  learner: { name: string; admNo: string; className: string | null };
  exams: ExamResult[]; // newest first
}

export interface TermGroup {
  key: string;
  year: string;
  term: string;
  exams: ExamResult[]; // newest first
  mean: number | null; // average of the exam means in this term
}

export async function fetchLearnerResults(signal?: AbortSignal): Promise<LearnerResults> {
  const res = await fetch(apiUrl("/learner/results"), { headers: authHeaders(), signal });
  const body = await res.json().catch(() => null);

  if (res.status === 401) {
    clearSession();
    throw new ApiError("Your session has ended. Please sign in again.", 401);
  }
  if (!res.ok) throw new ApiError(body?.message ?? "Could not load your results. Please try again.", res.status);
  return body as LearnerResults;
}

/** Groups newest-first exams into terms, keeping the order (newest term first, newest exam first). */
export function groupByTerm(exams: ExamResult[]): TermGroup[] {
  const map = new Map<string, TermGroup>();
  exams.forEach((e) => {
    const key = `${e.year}|${e.term}`;
    const g = map.get(key) ?? { key, year: e.year, term: e.term, exams: [], mean: null };
    g.exams.push(e);
    map.set(key, g);
  });
  return Array.from(map.values()).map((g) => {
    const means = g.exams.map((e) => e.mean).filter((m): m is number => typeof m === "number");
    return { ...g, mean: means.length ? Math.round((means.reduce((a, b) => a + b, 0) / means.length) * 10) / 10 : null };
  });
}