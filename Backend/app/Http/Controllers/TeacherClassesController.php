<?php

namespace App\Http\Controllers;

use App\Services\ClassSummaries;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * GET /teacher/classes   the "My classes" page
 *
 * Teachers get one card per stream and subject they are assigned (teaching_assignments).
 * HOI and Deputy get one card per stream, across all subjects.
 *
 * Mean, previous mean and trend use SUBMITTED and PUBLISHED marks, so a teacher sees their class
 * as soon as they submit. (The Results page counts published marks only.)
 */
class TeacherClassesController extends Controller
{
    /**
     * false: a class is everyone in the stream, the same as marks entry and Results.
     * true:  a subject class is only the learners recorded as taking that subject (learner_subjects),
     *        which makes sense once every subject sheet is also limited to those learners.
     */
    private const ONLY_LEARNERS_TAKING_SUBJECT = false;

    private function authUser(Request $request): object
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');

        return $user;
    }

    public function index(Request $request): JsonResponse
    {
        $user = $this->authUser($request);
        $role = strtoupper((string) $user->role);
        abort_unless(in_array($role, ['TEACHER', 'HOI', 'DEPUTY'], true), 403, 'This page is for staff.');
        $isAdmin = $role !== 'TEACHER';

        $year = DB::table('academic_years')
            ->when($request->integer('year_id'), fn ($q, $id) => $q->where('id', $id), fn ($q) => $q->where('is_current', 1))
            ->first();

        if (! $year) {
            return response()->json(['meta' => ['year' => null, 'latestExam' => null, 'scope' => $isAdmin ? 'school' : 'mine', 'note' => 'No current academic year is set up.'], 'classes' => []]);
        }

        $classes = $isAdmin ? $this->allStreams() : $this->myAssignments($user->id, $year->id);

        $exams = DB::table('exam_types')->where('academic_year_id', $year->id)->where('is_active', true)->orderBy('id')->get()
            ->map(fn ($e) => ['id' => (int) $e->id, 'name' => $e->name, 'max' => (int) $e->max_marks])->all();
        $latest = $exams ? end($exams) : null;

        $meta = ['year' => $year->name, 'latestExam' => $latest['name'] ?? null, 'scope' => $isAdmin ? 'school' : 'mine', 'note' => null];

        if (! $classes) {
            $meta['note'] = $isAdmin ? 'No classes are set up yet.' : 'You have no classes assigned for this year yet. Ask the Head of Institution to assign your teaching subjects.';

            return response()->json(['meta' => $meta, 'classes' => []]);
        }

        $streamIds = array_values(array_unique(array_column($classes, 'streamId')));
        $subjectIds = array_values(array_unique(array_filter(array_column($classes, 'subjectId'), fn ($s) => $s !== null)));

        /* ---- learners (active, not deleted), grouped by stream ---- */
        $learnersByStream = [];
        $allLearnerIds = [];
        DB::table('learners')->whereIn('stream_id', $streamIds)->whereNull('deleted_at')->where('status', 'active')
            ->orderBy('admission_no')->get()->each(function ($l) use (&$learnersByStream, &$allLearnerIds) {
                $row = (array) $l;
                $name = trim(implode(' ', array_filter([$row['first_name'] ?? null, $row['middle_name'] ?? null, $row['last_name'] ?? null])));
                $learnersByStream[(int) $l->stream_id][] = ['id' => (int) $l->id, 'admNo' => (string) $l->admission_no, 'name' => $name ?: (string) $l->admission_no];
                $allLearnerIds[] = (int) $l->id;
            });

        /* ---- who takes each subject (learner_subjects) ---- */
        $takes = [];
        if (self::ONLY_LEARNERS_TAKING_SUBJECT && $subjectIds && $allLearnerIds) {
            DB::table('learner_subjects')->where('academic_year_id', $year->id)->whereIn('subject_id', $subjectIds)->whereIn('learner_id', $allLearnerIds)
                ->get(['learner_id', 'subject_id'])->each(function ($r) use (&$takes) {
                    $takes[(int) $r->subject_id][(int) $r->learner_id] = true;
                });
        }

        /* ---- marks that count: submitted or published, as percentages ---- */
        $max = array_column($exams, 'max', 'id');
        $records = DB::table('assessment_marks as m')
            ->join('assessments as a', 'a.id', '=', 'm.assessment_id')
            ->where('a.academic_year_id', $year->id)
            ->whereIn('a.status', ['submitted', 'published'])
            ->whereIn('a.stream_id', $streamIds)
            ->when(! $isAdmin, fn ($q) => $q->whereIn('a.subject_id', $subjectIds))
            ->get(['a.stream_id', 'a.subject_id', 'a.exam_type_id', 'm.learner_id', 'm.score'])
            ->map(function ($m) use ($max) {
                $out = (float) ($max[$m->exam_type_id] ?? 0);
                $absent = strtoupper(trim((string) $m->score)) === 'ABS';

                return [(int) $m->stream_id, (int) $m->subject_id, (int) $m->exam_type_id, (int) $m->learner_id,
                    $absent || $out <= 0 ? null : min(100.0, (float) $m->score / $out * 100)];
            })->all();

        /* ---- "marks entered" for the newest exam type ---- */
        $entered = [];
        $sheets = [];
        $expected = [];
        if ($latest) {
            DB::table('assessment_marks as m')->join('assessments as a', 'a.id', '=', 'm.assessment_id')
                ->where('a.academic_year_id', $year->id)->where('a.exam_type_id', $latest['id'])->whereIn('a.stream_id', $streamIds)
                ->groupBy('a.stream_id', 'a.subject_id')->selectRaw('a.stream_id, a.subject_id, COUNT(*) as n')->get()
                ->each(function ($r) use (&$entered) {
                    $entered["{$r->stream_id}:{$r->subject_id}"] = (int) $r->n;
                });

            if ($isAdmin) {
                DB::table('assessments')->where('academic_year_id', $year->id)->where('exam_type_id', $latest['id'])->whereIn('stream_id', $streamIds)
                    ->get(['stream_id', 'subject_id', 'status'])->each(function ($r) use (&$sheets) {
                        $sheets["{$r->stream_id}:{$r->subject_id}"] = $r->status;
                    });
                DB::table('teaching_assignments')->where('academic_year_id', $year->id)->whereIn('stream_id', $streamIds)
                    ->distinct()->get(['stream_id', 'subject_id'])->each(function ($r) use (&$expected) {
                        $expected[(int) $r->stream_id][] = (int) $r->subject_id;
                    });
            }
        }

        $cards = (new ClassSummaries($exams, $records))
            ->build($classes, $learnersByStream, $takes, $entered, $sheets, $expected, $latest['id'] ?? null);

        return response()->json(['meta' => $meta, 'classes' => $cards]);
    }

    /** A teacher's stream + subject pairs for the year. */
    private function myAssignments(int $userId, int $yearId): array
    {
        $profileId = DB::table('staff_profiles')->where('user_id', $userId)->value('id');
        if (! $profileId) {
            return [];
        }

        // If your streams table records a class teacher, the "Class teacher" tag appears on those cards.
        $hasClassTeacher = Schema::hasColumn('streams', 'class_teacher_id');

        return DB::table('teaching_assignments as ta')
            ->join('streams as s', 's.id', '=', 'ta.stream_id')
            ->join('grades as g', 'g.id', '=', 's.grade_id')
            ->join('subjects as sub', 'sub.id', '=', 'ta.subject_id')
            ->where('ta.staff_profile_id', $profileId)
            ->where('ta.academic_year_id', $yearId)
            ->orderBy('g.level')->orderBy('s.name')->orderBy('sub.name')
            ->distinct()
            ->get(array_filter(['ta.stream_id', 'ta.subject_id', 's.name as stream', 'g.level', 'sub.name as subject', $hasClassTeacher ? 's.class_teacher_id' : null]))
            ->map(fn ($r) => [
                'streamId'     => (int) $r->stream_id,
                'subjectId'    => (int) $r->subject_id,
                'label'        => "Grade {$r->level} {$r->stream}",
                'code'         => "{$r->level}{$r->stream}",
                'subject'      => $r->subject,
                'classTeacher' => $hasClassTeacher && (int) ($r->class_teacher_id ?? 0) === (int) $profileId,
            ])->all();
    }

    /** HOI and Deputy: every stream, all subjects together. */
    private function allStreams(): array
    {
        return DB::table('streams as s')->join('grades as g', 'g.id', '=', 's.grade_id')
            ->orderBy('g.level')->orderBy('s.name')
            ->get(['s.id', 's.name as stream', 'g.level'])
            ->map(fn ($r) => [
                'streamId' => (int) $r->id, 'subjectId' => null, 'label' => "Grade {$r->level} {$r->stream}",
                'code' => "{$r->level}{$r->stream}", 'subject' => 'All subjects', 'classTeacher' => false,
            ])->all();
    }
}