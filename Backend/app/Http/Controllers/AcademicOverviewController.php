<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * GET /academic/overview?exam_type_id=
 * Everything the HOI Academic Overview page needs, for the current academic year.
 * Marks count once their assessment is submitted or published.
 */
class AcademicOverviewController extends Controller
{
    private const IN = ['submitted', 'published'];
    private const LEFT = ['inactive', 'transferred', 'left', 'withdrawn', 'graduated'];
    private const GRADES = [10, 11, 12];

    public function show(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');
        abort_unless(in_array(strtoupper((string) $user->role), ['HOI', 'DEPUTY'], true), 403, 'This page is for school leaders.');

        $year = DB::table('academic_years')->where('is_current', 1)->first();
        abort_unless($year, 404, 'No current academic year is set.');
        $yr = (array) $year;
        $yearLabel = (string) ($yr['label'] ?? $yr['name'] ?? $yr['year'] ?? $year->id);

        /* ----- exams (assessments) of this year, in the order they were created ----- */
        $etYear = $this->col('exam_types', ['academic_year_id', 'year_id']) ?? 'academic_year_id';
        $etMax = $this->col('exam_types', ['max_marks', 'max']) ?? 'max_marks';
        $exams = DB::table('exam_types')->where($etYear, $year->id)->orderBy('id')->get()
            ->map(fn ($e) => (object) ['id' => (int) $e->id, 'name' => (string) $e->name, 'max' => (float) ($e->{$etMax} ?? 100)])
            ->values();

        if ($exams->isEmpty()) {
            return response()->json($this->payload($yearLabel, [], null, '', null, [], [], [], [], [], [], [], [], []));
        }

        $aYear = $this->col('assessments', ['academic_year_id', 'year_id']) ?? 'academic_year_id';
        $aExam = $this->col('assessments', ['exam_type_id']) ?? 'exam_type_id';

        /* ----- which exam: the one asked for, else the latest that has marks ----- */
        $selected = $exams->firstWhere('id', (int) $request->query('exam_type_id'));
        if (! $selected) {
            $withMarks = DB::table('assessments')->where($aYear, $year->id)->whereIn('status', self::IN)
                ->distinct()->pluck($aExam)->map(fn ($i) => (int) $i)->all();
            $selected = $exams->last(fn ($e) => in_array($e->id, $withMarks, true)) ?? $exams->last();
        }
        $pos = $exams->search(fn ($e) => $e->id === $selected->id);
        $prev = $pos > 0 ? $exams[$pos - 1] : null;

        /* ----- classes ----- */
        $sq = DB::table('streams as s')->join('grades as g', 'g.id', '=', 's.grade_id')
            ->orderBy('g.level')->orderBy('s.name');
        if (Schema::hasColumn('streams', 'academic_year_id')) {
            $sq->where('s.academic_year_id', $year->id);
        }
        $streams = $sq->get(['s.id', 's.name', 'g.level']);

        $lq = DB::table('learners')->select('stream_id', DB::raw('COUNT(*) as n'))->groupBy('stream_id');
        if (Schema::hasColumn('learners', 'status')) {
            $lq->where(fn ($w) => $w->whereNull('status')->orWhereNotIn('status', self::LEFT));
        }
        $counts = $lq->pluck('n', 'stream_id');

        /* ----- subjects, and which class takes which ----- */
        $assign = DB::table('teaching_assignments')->where('academic_year_id', $year->id)->get(['stream_id', 'subject_id']);
        $asm = DB::table('assessments')->where($aYear, $year->id)->where($aExam, $selected->id)->get(['stream_id', 'subject_id', 'status']);

        $subjectIds = $assign->pluck('subject_id')->merge($asm->pluck('subject_id'))->map(fn ($i) => (int) $i)->unique()->values();
        $subjects = DB::table('subjects')->whereIn('id', $subjectIds)->orderBy('name')->get(['id', 'name']);

        $offered = [];
        foreach ($assign as $a) {
            $offered[(int) $a->stream_id.':'.(int) $a->subject_id] = true;
        }
        $inSet = [];
        foreach ($asm as $a) {
            $offered[(int) $a->stream_id.':'.(int) $a->subject_id] = true;
            if (in_array(strtolower((string) $a->status), self::IN, true)) {
                $inSet[(int) $a->stream_id.':'.(int) $a->subject_id] = true;
            }
        }

        /* ----- scores ----- */
        $cur = $this->scores((int) $year->id, $selected, $aYear, $aExam);
        $prv = $prev ? $this->scores((int) $year->id, $prev, $aYear, $aExam) : collect();

        $meanOf = fn (Collection $s) => $s->groupBy(fn ($r) => $r->stream_id.':'.$r->subject_id)
            ->map(fn ($g) => round($g->avg('pct'), 1));
        $curMeans = $meanOf($cur);
        $prvMeans = $meanOf($prv);

        $attendance = $this->attendance((int) $year->id);
        $teachers = $this->classTeachers();

        $classes = [];
        $means = [];
        $prevM = [];
        $off = [];
        $sub = [];
        $att = [];
        foreach ($streams as $s) {
            $sid = (int) $s->id;
            $classes[] = [
                'id'        => $s->level.strtoupper(preg_replace('/\s+/', '', (string) $s->name)),
                'grade'     => (int) $s->level,
                'teacher'   => $teachers[$sid] ?? '',
                'learners'  => (int) ($counts[$sid] ?? 0),
                'stats'     => $this->stats($cur, $sid),
                'prevStats' => $this->stats($prv, $sid),
            ];
            $means[] = $subjects->map(fn ($j) => $curMeans[$sid.':'.$j->id] ?? null)->all();
            $prevM[] = $subjects->map(fn ($j) => $prvMeans[$sid.':'.$j->id] ?? null)->all();
            $off[] = $subjects->map(fn ($j) => isset($offered[$sid.':'.$j->id]))->all();
            $sub[] = $subjects->map(fn ($j) => isset($inSet[$sid.':'.$j->id]))->all();
            $att[] = $attendance[$sid] ?? null;
        }

        /* ----- trend across every exam that has marks ----- */
        $gradeOf = $streams->mapWithKeys(fn ($s) => [(int) $s->id => (int) $s->level]);
        $labels = [];
        $byGrade = array_fill_keys(self::GRADES, []);
        foreach ($exams as $e) {
            $sc = $e->id === $selected->id ? $cur : ($prev && $e->id === $prev->id ? $prv : $this->scores((int) $year->id, $e, $aYear, $aExam));
            if ($sc->isEmpty()) {
                continue;
            }
            $labels[] = $e->name;
            foreach (self::GRADES as $g) {
                $rows = $sc->filter(fn ($r) => ($gradeOf[$r->stream_id] ?? null) === $g);
                $byGrade[$g][] = $rows->isEmpty() ? null : round($rows->avg('pct'), 1);
            }
        }

        return response()->json($this->payload(
            $yearLabel, $exams->map(fn ($e) => ['id' => $e->id, 'name' => $e->name])->all(),
            $selected->id, $selected->name, $prev?->name,
            $classes, $subjects->pluck('name')->all(), $means, $prevM, $off, $sub, $att, $labels, $byGrade,
        ));
    }

    /* ---------- helpers ---------- */

    private function payload(string $yearLabel, array $exams, ?int $examId, string $examName, ?string $prevName,
        array $classes, array $subjects, array $means, array $prev, array $offered, array $submitted,
        array $attendance, array $labels, array $byGrade): array
    {
        return [
            'yearLabel' => $yearLabel, 'exams' => $exams, 'examId' => $examId, 'examName' => $examName, 'prevName' => $prevName,
            'classes' => $classes, 'subjects' => $subjects, 'means' => $means, 'prev' => $prev,
            'offered' => $offered, 'submitted' => $submitted, 'attendance' => $attendance,
            'trend' => ['labels' => $labels, 'byGrade' => $byGrade ?: array_fill_keys(self::GRADES, [])],
        ];
    }

    private function col(string $table, array $candidates): ?string
    {
        foreach ($candidates as $c) {
            if (Schema::hasColumn($table, $c)) {
                return $c;
            }
        }

        return null;
    }
    /** One row per learner mark for an exam, as a percentage of the exam's maximum. Empty marks are skipped. */
    private function scores(int $yearId, object $exam, string $aYear, string $aExam): Collection
    {
        $max = max(1.0, $exam->max);

        return DB::table('assessment_marks as m')
            ->join('assessments as a', 'a.id', '=', 'm.assessment_id')
            ->where("a.$aYear", $yearId)
            ->where("a.$aExam", $exam->id)
            ->whereIn('a.status', self::IN)
            ->get(['a.stream_id', 'a.subject_id', 'm.learner_id', 'm.score'])
            ->filter(fn ($r) => is_numeric($r->score))
            ->map(fn ($r) => (object) [
                'stream_id' => (int) $r->stream_id,
                'subject_id' => (int) $r->subject_id,
                'learner_id' => (int) $r->learner_id,
                'pct' => min(100.0, (float) $r->score / $max * 100),
            ])
            ->values();
    }
    /** Pass rate and performance bands from each learner's average across subjects. */
    private function stats(Collection $scores, int $streamId): ?array
    {
        $per = $scores->where('stream_id', $streamId)->groupBy('learner_id')->map(fn ($g) => $g->avg('pct'));
        $n = $per->count();
        if ($n === 0) {
            return null;
        }
        $c = fn (callable $f) => $per->filter($f)->count();

        return [
            'n'           => $n,
            'pass'        => round($c(fn ($v) => $v >= 50) / $n * 100, 1),
            'below'       => $c(fn ($v) => $v < 40) / $n,
            'approaching' => $c(fn ($v) => $v >= 40 && $v < 50) / $n,
            'meeting'     => $c(fn ($v) => $v >= 50 && $v < 80) / $n,
            'exceeding'   => $c(fn ($v) => $v >= 80) / $n,
            'belowCount'  => $c(fn ($v) => $v < 40),
        ];
    }

    /** stream_id => attendance %, from whatever attendance records exist. Empty when there are none. */
    private function attendance(int $yearId): array
    {
        $t = 'attendance_records';
        if (! Schema::hasTable($t) || ! Schema::hasTable('learners')) {
            return [];
        }
        $lc = $this->col($t, ['learner_id', 'student_id']);
        $sc = $this->col($t, ['status']);
        if (! $lc || ! $sc) {
            return [];
        }
        $q = DB::table("$t as r")->join('learners as l', 'l.id', '=', "r.$lc")
            ->select('l.stream_id', DB::raw('COUNT(*) as total'),
                DB::raw("SUM(CASE WHEN UPPER(r.$sc) IN ('A','ABSENT') THEN 0 ELSE 1 END) as present"))
            ->groupBy('l.stream_id');
        if (Schema::hasColumn($t, 'academic_year_id')) {
            $q->where('r.academic_year_id', $yearId);
        }

        return $q->get()->mapWithKeys(fn ($r) => [(int) $r->stream_id => $r->total ? round($r->present / $r->total * 100, 1) : null])->all();
    }

    /** stream_id => class teacher name, when the streams table records one. */
    private function classTeachers(): array
    {
        if (! Schema::hasColumn('streams', 'class_teacher_id') || ! Schema::hasTable('staff_profiles')) {
            return [];
        }

        return DB::table('streams as s')->join('staff_profiles as p', 'p.id', '=', 's.class_teacher_id')
            ->get(['s.id', 'p.first_name', 'p.last_name'])
            ->mapWithKeys(fn ($r) => [(int) $r->id => trim(($r->first_name ?? '').' '.($r->last_name ?? ''))])->all();
    }
}