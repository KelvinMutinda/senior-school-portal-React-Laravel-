<?php

namespace App\Http\Controllers;

use App\Services\ResultsAnalyser;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * GET /learner/results
 *
 * The signed-in learner's own published results, one entry per exam, newest first.
 * Same rules as ResultsController: only PUBLISHED marks, ABS is left out (never counted as 0),
 * marks are turned into percentages using exam_types.max_marks, and a learner's mean is the
 * average of their subject percentages. Stream and grade positions share a position on ties.
 *
 * The learner is found from the login (learners.user_id), never from anything the browser sends,
 * so one learner can never ask for another learner's results.
 */
class LearnerResultsController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');
        abort_unless(strtoupper((string) $user->role) === 'LEARNER', 403, 'Only learners can open their own results here.');

        $learner = DB::table('learners')->where('user_id', $user->id)->whereNull('deleted_at')->first();
        abort_unless($learner, 404, 'No learner record is linked to this account.');

        $fullName = trim(implode(' ', array_filter([$learner->first_name, $learner->middle_name, $learner->last_name])));
        $out = [
            'learner' => ['name' => $fullName ?: $user->name, 'admNo' => (string) $learner->admission_no, 'className' => null],
            'exams'   => [],
        ];

        // Every published mark this learner has. The sheet's stream_id is the class they were in at the time.
        $mine = DB::table('assessment_marks as m')
            ->join('assessments as a', 'a.id', '=', 'm.assessment_id')
            ->where('m.learner_id', $learner->id)
            ->where('a.status', 'published')
            ->get(['a.academic_year_id as year', 'a.exam_type_id as exam', 'a.stream_id as stream', 'a.subject_id as subject', 'm.score']);

        if ($mine->isEmpty()) {
            return response()->json($out);
        }

        $examTypes = DB::table('exam_types')->whereIn('id', $mine->pluck('exam')->unique()->values())->get()->keyBy('id');
        $years     = DB::table('academic_years')->whereIn('id', $mine->pluck('year')->unique()->values())->get()->keyBy('id');
        $subjects  = DB::table('subjects')->pluck('name', 'id');
        $streams   = DB::table('streams as s')->join('grades as g', 'g.id', '=', 's.grade_id')
            ->get(['s.id', 's.name', 's.grade_id', 'g.level'])->keyBy('id');

        // Learners who count in positions: active and not deleted (the learner is always included).
        $active = array_flip(DB::table('learners')->whereNull('deleted_at')->where('status', 'active')->pluck('id')->all());
        $active[$learner->id] = true;

        // Everyone's marks for the same exams in the same grades, to work out averages and positions.
        $gradeIds = $mine->pluck('stream')->unique()->map(fn ($s) => $streams[$s]->grade_id ?? null)->filter()->unique()->values();
        $cohort = DB::table('assessment_marks as m')
            ->join('assessments as a', 'a.id', '=', 'm.assessment_id')
            ->join('streams as s', 's.id', '=', 'a.stream_id')
            ->where('a.status', 'published')
            ->whereIn('a.exam_type_id', $examTypes->keys())
            ->whereIn('a.academic_year_id', $years->keys())
            ->whereIn('s.grade_id', $gradeIds)
            ->get(['m.learner_id', 'm.score', 'a.academic_year_id as year', 'a.exam_type_id as exam', 'a.stream_id as stream',
                'a.subject_id as subject', 's.grade_id as grade'])
            ->groupBy(fn ($r) => $r->year . '|' . $r->exam);

        $toPct = function ($score, float $max): ?float {
            if ($score === null || trim((string) $score) === '' || strtoupper(trim((string) $score)) === 'ABS' || $max <= 0) {
                return null;
            }

            return min(100.0, (float) $score / $max * 100);
        };

        $exams = [];

        foreach ($mine->groupBy(fn ($r) => $r->year . '|' . $r->exam) as $key => $rows) {
            [$yearId, $examId] = array_map('intval', explode('|', $key));
            $et = $examTypes[$examId] ?? null;
            $streamId = (int) $rows->first()->stream;
            $stream = $streams[$streamId] ?? null;
            if (! $et || ! $stream) {
                continue;
            }
            $max = (float) $et->max_marks;

            // pcts[learnerId][subjectId] for the whole grade in this exam
            $pcts = [];
            $streamOf = [];
            foreach (($cohort[$key] ?? collect())->where('grade', $stream->grade_id) as $r) {
                if (! isset($active[$r->learner_id])) {
                    continue;
                }
                $p = $toPct($r->score, $max);
                if ($p === null) {
                    continue;
                }
                $pcts[$r->learner_id][$r->subject] = $p;
                $streamOf[$r->learner_id] = (int) $r->stream;
            }

            $means = array_map(fn ($v) => array_sum($v) / count($v), $pcts);
            $gradeIdsInExam = array_keys($pcts);
            $streamIdsInExam = array_keys(array_filter($streamOf, fn ($s) => $s === $streamId));

            $rank = function (array $ids) use ($means): array {
                $ids = array_values(array_filter($ids, fn ($id) => isset($means[$id])));
                usort($ids, fn ($a, $b) => $means[$b] <=> $means[$a]);
                $pos = [];
                $prev = null;
                $prevRank = 0;
                foreach ($ids as $i => $id) {
                    $r = ($prev !== null && abs($means[$id] - $prev) < 1e-9) ? $prevRank : $i + 1;
                    $pos[$id] = $r;
                    $prev = $means[$id];
                    $prevRank = $r;
                }

                return [$pos, count($ids)];
            };
            $avgOf = function (array $ids, int $subjectId) use ($pcts): ?float {
                $v = [];
                foreach ($ids as $id) {
                    if (isset($pcts[$id][$subjectId])) {
                        $v[] = $pcts[$id][$subjectId];
                    }
                }

                return $v ? round(array_sum($v) / count($v), 1) : null;
            };

            [$streamPos, $streamSize] = $rank($streamIdsInExam);
            [$gradePos, $gradeSize] = $rank($gradeIdsInExam);

            $points = 0;
            $scores = $rows->map(function ($r) use ($toPct, $max, $subjects, $avgOf, $streamIdsInExam, $gradeIdsInExam, &$points) {
                $p = $toPct($r->score, $max);
                $band = $p === null ? null : ResultsAnalyser::band($p);
                $points += $band['points'] ?? 0;

                return [
                    'subject' => $subjects[$r->subject] ?? 'Subject',
                    'score'   => $p === null ? null : round($p, 1),
                    'raw'     => is_numeric($r->score) ? (float) $r->score : null,
                    'max'     => (int) $max,
                    'absent'  => strtoupper(trim((string) $r->score)) === 'ABS',
                    'code'    => $band['code'] ?? null,
                    'level'   => $band['level'] ?? null,
                    'points'  => $band['points'] ?? null,
                    'stream'  => $avgOf($streamIdsInExam, (int) $r->subject),
                    'grade'   => $avgOf($gradeIdsInExam, (int) $r->subject),
                ];
            })->sortBy('subject')->values()->all();

            $mean = $means[$learner->id] ?? null;
            $overall = $mean === null ? null : ResultsAnalyser::band($mean);

            // Term and date: use exam_types.term / exam_date if you have them, else read "Term 2" from the name.
            $termRaw = $et->term ?? null;
            if ($termRaw === null || $termRaw === '') {
                $termRaw = preg_match('/term\s*([123])/i', (string) $et->name, $m) ? $m[1] : null;
            }
            $term = $termRaw === null ? 'Exams' : (is_numeric($termRaw) ? "Term {$termRaw}" : (string) $termRaw);
            $date = $et->exam_date ?? $et->date ?? $et->starts_on ?? null;
            $date = $date ? substr((string) $date, 0, 10) : null;
            $yearName = (string) ($years[$yearId]->name ?? $yearId);

            $exams[] = [
                'id'             => "{$yearId}-{$examId}",
                'name'           => $et->name,
                'year'           => $yearName,
                'term'           => $term,
                'date'           => $date,
                'className'      => "Grade {$stream->level} {$stream->name}",
                'mean'           => $mean === null ? null : round($mean, 1),
                'code'           => $overall['code'] ?? null,
                'level'          => $overall['level'] ?? null,
                'points'         => $points,
                'streamPosition' => $streamPos[$learner->id] ?? null,
                'streamSize'     => $streamSize,
                'gradePosition'  => $gradePos[$learner->id] ?? null,
                'gradeSize'      => $gradeSize,
                'scores'         => $scores,
                '_k'             => [$yearName, (int) preg_replace('/\D/', '', $term), $date ?? '', $examId],
            ];
        }

        // Newest first: latest year, then latest term, then latest exam.
        usort($exams, fn ($a, $b) => $b['_k'] <=> $a['_k']);
        $exams = array_map(fn ($e) => array_diff_key($e, ['_k' => 1]), $exams);

        $out['exams'] = $exams;
        $out['learner']['className'] = $exams[0]['className'] ?? null;

        return response()->json($out);
    }
}