<?php

namespace App\Http\Controllers\Teacher;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class AttendanceController extends Controller
{
    /* ---------- helpers ---------- */

    private function staffId(Request $request): int
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');

        $id = DB::table('staff_profiles')->where('user_id', $user->id)->value('id');
        abort_unless($id, 403, 'No staff profile is linked to this account.');

        return (int) $id;
    }

    private function currentYearId(): ?int
    {
        $id = DB::table('academic_years')->where('is_current', 1)->value('id')
            ?? DB::table('academic_years')->orderByDesc('name')->value('id');

        return $id ? (int) $id : null;
    }

    /** The term whose dates cover the given day, or null (holiday / not set up). */
    private function termFor(string $date): ?object
    {
        return DB::table('terms')
            ->where('starts_on', '<=', $date)
            ->where('ends_on', '>=', $date)
            ->first();
    }

    /** The term to use for "this term" counts: today's term, else the latest one that has started. */
    private function currentTerm(): ?object
    {
        $today = now()->toDateString();

        return $this->termFor($today)
            ?? DB::table('terms')->where('starts_on', '<=', $today)->orderByDesc('starts_on')->first();
    }

    private function isClassTeacher(int $staffId, int $streamId, int $yearId): bool
    {
        return DB::table('class_teachers')
            ->where('staff_profile_id', $staffId)
            ->where('stream_id', $streamId)
            ->where('academic_year_id', $yearId)
            ->exists();
    }

    /** The daily class register for a stream and date (not tied to a timetable lesson). */
    private function findSession(int $streamId, string $date): ?object
    {
        return DB::table('attendance_sessions')
            ->where('stream_id', $streamId)
            ->where('date', $date)
            ->whereNull('timetable_entry_id')
            ->whereNull('subject_id')
            ->first();
    }

    /** Active, non-deleted learners in a class (same rule as the marks sheet). */
    private function activeLearners(array|int $streamIds)
    {
        return DB::table('learners')
            ->whereIn('stream_id', (array) $streamIds)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->orderBy('admission_no')
            ->get();
    }

    private function learnerName(object $l): string
    {
        $parts = array_filter([
            trim((string) ($l->first_name ?? '')),
            trim((string) ($l->middle_name ?? '')),
            trim((string) ($l->last_name ?? '')),
        ]);

        return $parts ? implode(' ', $parts) : (string) $l->admission_no;
    }

    /* ---------- GET /teacher/attendance/classes ---------- */

    /** The classes this teacher is class teacher of this year, with learners and recent registers. */
    public function classes(Request $request): JsonResponse
    {
        $staffId = $this->staffId($request);
        $yearId = $this->currentYearId();

        if (! $yearId) {
            return response()->json(['classes' => []]);
        }

        $streams = DB::table('class_teachers as ct')
            ->join('streams as s', 's.id', '=', 'ct.stream_id')
            ->join('grades as g', 'g.id', '=', 's.grade_id')
            ->where('ct.staff_profile_id', $staffId)
            ->where('ct.academic_year_id', $yearId)
            ->orderBy('g.name')
            ->orderBy('s.name')
            ->get(['s.id', 's.name as stream_name', 'g.name as grade_name'])
            ->unique('id')
            ->values();

        if ($streams->isEmpty()) {
            return response()->json(['classes' => []]);
        }

        $streamIds = $streams->pluck('id')->all();
        $learners = $this->activeLearners($streamIds)->groupBy('stream_id');

        // Absences ('A') this term, per learner
        $term = $this->currentTerm();
        $absences = $term
            ? DB::table('attendance_records as r')
                ->join('attendance_sessions as ses', 'ses.id', '=', 'r.attendance_session_id')
                ->where('ses.term_id', $term->id)
                ->whereIn('ses.stream_id', $streamIds)
                ->where('r.status', 'A')
                ->groupBy('r.learner_id')
                ->selectRaw('r.learner_id, COUNT(*) as n')
                ->pluck('n', 'learner_id')
            : collect();

        $classes = $streams->map(function ($s) use ($learners, $absences) {
            $recent = DB::table('attendance_sessions as ses')
                ->leftJoin('attendance_records as r', 'r.attendance_session_id', '=', 'ses.id')
                ->where('ses.stream_id', $s->id)
                ->whereNull('ses.timetable_entry_id')
                ->whereNull('ses.subject_id')
                ->groupBy('ses.id', 'ses.date')
                ->orderByDesc('ses.date')
                ->limit(5)
                ->selectRaw("ses.date, COUNT(r.id) as total, COALESCE(SUM(r.status IN ('P','L')), 0) as present")
                ->get();

            return [
                'id'   => (string) $s->id,
                'name' => trim($s->grade_name . ' ' . $s->stream_name),
                'learners' => $learners->get($s->id, collect())->map(fn ($l) => [
                    'id'    => (string) $l->id,
                    'name'  => $this->learnerName($l),
                    'admNo' => (string) $l->admission_no,
                    'absencesThisTerm' => (int) ($absences[$l->id] ?? 0),
                ])->values()->all(),
                'recent' => $recent->map(fn ($r) => [
                    'date'    => substr((string) $r->date, 0, 10),
                    'period'  => 'Class register',
                    'present' => (int) $r->present,
                    'total'   => (int) $r->total,
                ])->all(),
            ];
        })->values();

        return response()->json(['classes' => $classes]);
    }

    /* ---------- GET /teacher/attendance/register ---------- */

    /** A saved register for one class and day, so reopening a day shows what was marked. */
    public function register(Request $request): JsonResponse
    {
        $q = $request->validate([
            'stream_id' => ['required', 'integer', 'exists:streams,id'],
            'date'      => ['required', 'date_format:Y-m-d'],
        ]);

        $staffId = $this->staffId($request);
        $yearId = $this->termFor($q['date'])?->academic_year_id ?? $this->currentYearId();

        abort_unless(
            $yearId && $this->isClassTeacher($staffId, (int) $q['stream_id'], (int) $yearId),
            403,
            'Only the class teacher can open this register.'
        );

        $session = $this->findSession((int) $q['stream_id'], $q['date']);

        if (! $session) {
            return response()->json(['saved' => false, 'savedAt' => null, 'records' => (object) []]);
        }

        $records = DB::table('attendance_records')
            ->where('attendance_session_id', $session->id)
            ->get(['learner_id', 'status', 'remarks'])
            ->mapWithKeys(fn ($r) => [
                (string) $r->learner_id => ['status' => $r->status, 'note' => $r->remarks],
            ])
            ->all();

        return response()->json([
            'saved'   => count($records) > 0,
            'savedAt' => $session->taken_at ? \Illuminate\Support\Carbon::parse($session->taken_at)->toIso8601String() : null,
            'records' => (object) $records,
        ]);
    }

    /* ---------- POST /teacher/attendance/register ---------- */

    public function save(Request $request): JsonResponse
    {
        $data = $request->validate([
            'stream_id'         => ['required', 'integer', 'exists:streams,id'],
            'date'              => ['required', 'date_format:Y-m-d', 'before_or_equal:today'],
            'records'           => ['required', 'array', 'min:1'],
            'records.*.status'  => ['required', 'in:P,A,L,E'],
            'records.*.note'    => ['nullable', 'string', 'max:255'],
        ]);

        $staffId = $this->staffId($request);
        $streamId = (int) $data['stream_id'];

        $term = $this->termFor($data['date']);
        if (! $term) {
            throw ValidationException::withMessages(['date' => 'No term is set up for this date, so a register cannot be saved for it.']);
        }

        abort_unless(
            $this->isClassTeacher($staffId, $streamId, (int) $term->academic_year_id),
            403,
            'Only the class teacher can take this register.'
        );

        // Every learner in the class must be marked, and nobody from outside it
        $learners = $this->activeLearners($streamId)->keyBy('id');

        foreach (array_keys($data['records']) as $learnerId) {
            if (! $learners->has((int) $learnerId)) {
                throw ValidationException::withMessages(['records' => 'A status was sent for a learner who is not in this class.']);
            }
        }

        $missing = $learners->count() - count($data['records']);
        if ($missing > 0) {
            throw ValidationException::withMessages(['records' => "{$missing} learner(s) have no status. Mark every learner before saving."]);
        }

        $now = now();

        DB::transaction(function () use ($request, $data, $streamId, $term, $now) {
            $existing = $this->findSession($streamId, $data['date']);

            if ($existing) {
                $sessionId = $existing->id;
                DB::table('attendance_sessions')->where('id', $sessionId)->update([
                    'term_id'    => $term->id,
                    'taken_by'   => $request->user()->id, // if this column points at staff_profiles, use the staff id instead
                    'taken_at'   => $now,
                    'updated_at' => $now,
                ]);
            } else {
                $sessionId = DB::table('attendance_sessions')->insertGetId([
                    'term_id'            => $term->id,
                    'stream_id'          => $streamId,
                    'timetable_entry_id' => null,
                    'subject_id'         => null,
                    'date'               => $data['date'],
                    'taken_by'           => $request->user()->id, // see note above
                    'taken_at'           => $now,
                    'created_at'         => $now,
                    'updated_at'         => $now,
                ]);
            }

            DB::table('attendance_records')->where('attendance_session_id', $sessionId)->delete();

            DB::table('attendance_records')->insert(
                collect($data['records'])->map(function ($r, $learnerId) use ($sessionId, $now) {
                    $note = isset($r['note']) ? trim((string) $r['note']) : '';

                    return [
                        'attendance_session_id' => $sessionId,
                        'learner_id'            => (int) $learnerId,
                        'status'                => $r['status'],
                        'remarks'               => $r['status'] === 'P' || $note === '' ? null : $note,
                        'created_at'            => $now,
                        'updated_at'            => $now,
                    ];
                })->values()->all()
            );
        });

        return response()->json([
            'message' => 'Register saved.',
            'savedAt' => $now->toIso8601String(),
        ]);
    }
}