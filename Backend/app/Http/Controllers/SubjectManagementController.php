<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;

/**
 * HOI: add (active at once), edit, approve, archive, restore.
 * Deputy: add (waits for HOI approval) and edit drafts or pending subjects.
 */
class SubjectManagementController extends Controller
{
    private const LEVELS = ['Grade 10', 'Grade 11', 'Grade 12'];
    private const TERMS = ['Term 1', 'Term 2', 'Term 3'];
    private const SCALES = ['percentage' => 'School percentage bands', 'competency' => 'Competency levels'];

    /** GET /manage/subjects : the list plus everything the form needs */
    public function index(Request $request): JsonResponse
    {
        $this->role($request);

        $departments = DB::table('departments')->orderBy('name')->get(['id', 'name']);
        $names = $departments->pluck('name', 'id');
        $teachers = DB::table('staff_subjects')->get()->groupBy('subject_id');
        $pathways = DB::table('pathway_subject')->get()->groupBy('subject_id');

        $subjects = DB::table('subjects')->orderBy('name')->get()->map(function ($s) use ($names, $teachers, $pathways) {
            $list = fn ($v) => $v ? json_decode($v, true) : [];
            $ids = fn ($rows, string $col) => collect($rows)->map(fn ($r) => (string) $r->{$col})->values()->all();

            return [
                'id' => (string) $s->id,
                'name' => $s->name,
                'code' => $s->code,
                'shortName' => $s->short_name ?? '',
                'kind' => $s->is_core ? 'core' : 'elective',
                'status' => $s->status,
                'departmentId' => (string) ($s->department_id ?? ''),
                'department' => $names[$s->department_id] ?? '',
                'description' => $s->description ?? '',
                'levels' => $list($s->levels),
                'terms' => $list($s->terms),
                'streams' => $list($s->streams),
                'lessonsPerWeek' => $s->lessons_per_week,
                'doubleLessons' => (bool) $s->double_lessons,
                'teacherIds' => $ids($teachers->get($s->id), 'staff_profile_id'),
                'leadTeacherId' => (string) ($s->lead_staff_profile_id ?? ''),
                'pathwayIds' => $ids($pathways->get($s->id), 'pathway_id'),
                'gradeScaleId' => $s->grade_scale ?? '',
                'weights' => ['cat' => $s->weight_cat, 'project' => $s->weight_project, 'exam' => $s->weight_exam],
                'aiEnabled' => (bool) $s->ai_enabled,
                'aiPauseDuringExams' => (bool) $s->ai_pause_during_exams,
                'effectiveTerm' => $s->effective_term ?? '',
                'approverNote' => $s->approver_note ?? '',
            ];
        });

        $staff = DB::table('staff_profiles as p')
            ->join('users as u', 'u.id', '=', 'p.user_id')
            ->leftJoin('departments as d', 'd.id', '=', 'p.department_id')
            ->where('p.is_teaching', 1)
            ->where('p.status', '!=', 'left')
            ->get(['p.id', 'p.first_name', 'p.surname', 'u.name as user_name', 'd.name as department'])
            ->map(fn ($p) => [
                'id' => (string) $p->id,
                'name' => trim($p->first_name.' '.$p->surname) ?: $p->user_name,
                'department' => $p->department ?? '',
            ])
            ->sortBy('name')
            ->values();

        $option = fn ($r) => ['id' => (string) $r->id, 'name' => $r->name];
        $year = DB::table('academic_years')->where('is_current', 1)->value('name');

        return response()->json([
            'academicYear' => (string) $year,
            'subjects' => $subjects,
            'departments' => $departments->map($option),
            'pathways' => DB::table('pathways')->orderBy('name')->get(['id', 'name'])->map($option),
            'teachers' => $staff,
            'gradeScales' => collect(self::SCALES)->map(fn ($name, $id) => ['id' => $id, 'name' => $name])->values(),
            'levels' => self::LEVELS,
            'streams' => DB::table('streams')->distinct()->orderBy('name')->pluck('name'),
            'terms' => self::TERMS,
        ]);
    }

    /** POST /manage/subjects */
    public function store(Request $request): JsonResponse
    {
        $id = $this->save($request, null);

        return response()->json(['id' => (string) $id], 201);
    }

    /** PUT /manage/subjects/{id} */
    public function update(Request $request, int $id): JsonResponse
    {
        $this->save($request, $id);

        return response()->json(['id' => (string) $id]);
    }

    /** POST /manage/subjects/{id}/status : approve or restore ("active"), or archive. HOI only. */
    public function setStatus(Request $request, int $id): JsonResponse
    {
        abort_unless($this->role($request) === 'HOI', 403, 'Only the Head of Institution can do this.');
        $status = $request->validate(['status' => ['required', Rule::in(['active', 'archived'])]])['status'];
        abort_unless(DB::table('subjects')->where('id', $id)->exists(), 404, 'Subject not found.');

        DB::table('subjects')->where('id', $id)->update([
            'status' => $status,
            'is_active' => $status === 'active',
            'updated_at' => now(),
        ]);
        Log::info('Subject status changed', ['subject' => $id, 'status' => $status, 'by' => $request->user()->id]);

        return response()->json(['id' => (string) $id]);
    }

    private function role(Request $request): string
    {
        abort_unless($request->user(), 401, 'Your session has ended. Please sign in again.');
        $role = strtoupper((string) $request->user()->role);
        abort_unless(in_array($role, ['HOI', 'DEPUTY'], true), 403, 'Only school leaders can manage subjects.');

        return $role;
    }

    private function save(Request $request, ?int $id): int
    {
        $role = $this->role($request);
        $old = $id ? DB::table('subjects')->where('id', $id)->first() : null;
        abort_if($id && ! $old, 404, 'Subject not found.');
        abort_if($old && $old->status === 'archived', 422, 'Restore this subject before editing it.');
        abort_if($old && $role === 'DEPUTY' && $old->status === 'active', 403, 'Only the Head of Institution can edit an active subject.');

        $draft = $request->input('mode') === 'draft';
        abort_if($draft && $old && $old->status === 'active', 422, 'An active subject cannot be turned back into a draft.');
        $need = $draft ? 'nullable' : 'required';

        $d = $request->validate([
            'mode' => ['required', Rule::in(['draft', 'submit'])],
            'name' => ['required', 'string', 'max:255', Rule::unique('subjects', 'name')->ignore($id)],
            'code' => ['required', 'string', 'regex:/^[A-Za-z0-9-]{2,10}$/', Rule::unique('subjects', 'code')->ignore($id)],
            'shortName' => ['nullable', 'string', 'max:12'],
            'departmentId' => [$need, 'integer', 'exists:departments,id'],
            'kind' => [$need, Rule::in(['core', 'elective'])],
            'pathwayIds' => ['array'],
            'pathwayIds.*' => ['integer', 'distinct', 'exists:pathways,id'],
            'description' => ['nullable', 'string', 'max:2000'],
            'levels' => [$need, 'array'],
            'levels.*' => [Rule::in(self::LEVELS)],
            'terms' => [$need, 'array'],
            'terms.*' => [Rule::in(self::TERMS)],
            'streams' => ['array'],
            'streams.*' => ['string', 'exists:streams,name'],
            'lessonsPerWeek' => [$need, 'integer', 'between:1,12'],
            'doubleLessons' => ['boolean'],
            'teacherIds' => [$need, 'array'],
            'teacherIds.*' => ['integer', 'distinct', 'exists:staff_profiles,id'],
            'leadTeacherId' => [$need, 'integer', Rule::in($request->input('teacherIds', []))],
            'gradeScaleId' => [$need, Rule::in(array_keys(self::SCALES))],
            'weights.cat' => ['required', 'integer', 'between:0,100'],
            'weights.project' => ['required', 'integer', 'between:0,100'],
            'weights.exam' => ['required', 'integer', 'between:0,100'],
            'aiEnabled' => ['boolean'],
            'aiPauseDuringExams' => ['boolean'],
            'effectiveTerm' => [$need, 'string', 'max:30'],
            'approverNote' => ['nullable', 'string', 'max:1000'],
        ]);

        abort_if(! $draft && array_sum(array_map('intval', $d['weights'])) !== 100, 422, 'The weights must add up to 100%.');

        $status = $draft ? 'draft' : ($role === 'HOI' ? 'active' : 'pending');
        $json = fn (string $k) => json_encode($d[$k] ?? []);

        $row = [
            'name' => trim($d['name']),
            'code' => strtoupper($d['code']),
            'short_name' => $d['shortName'] ?? null,
            'department_id' => $d['departmentId'] ?? null,
            'is_core' => ($d['kind'] ?? null) === 'core',
            'is_active' => $status === 'active',
            'status' => $status,
            'description' => $d['description'] ?? null,
            'levels' => $json('levels'),
            'terms' => $json('terms'),
            'streams' => $json('streams'),
            'lessons_per_week' => $d['lessonsPerWeek'] ?? null,
            'double_lessons' => $d['doubleLessons'] ?? false,
            'lead_staff_profile_id' => $d['leadTeacherId'] ?? null,
            'grade_scale' => $d['gradeScaleId'] ?? null,
            'weight_cat' => $d['weights']['cat'],
            'weight_project' => $d['weights']['project'],
            'weight_exam' => $d['weights']['exam'],
            'ai_enabled' => $d['aiEnabled'] ?? true,
            'ai_pause_during_exams' => $d['aiPauseDuringExams'] ?? true,
            'effective_term' => $d['effectiveTerm'] ?? null,
            'approver_note' => $d['approverNote'] ?? null,
            'updated_at' => now(),
        ];

        $id = DB::transaction(function () use ($id, $row, $d) {
            if ($id) {
                DB::table('subjects')->where('id', $id)->update($row);
            } else {
                $id = DB::table('subjects')->insertGetId($row + ['created_at' => now()]);
            }

            DB::table('staff_subjects')->where('subject_id', $id)->delete();
            DB::table('staff_subjects')->insert(array_map(
                fn ($t) => ['subject_id' => $id, 'staff_profile_id' => $t], $d['teacherIds'] ?? []
            ));

            DB::table('pathway_subject')->where('subject_id', $id)->delete();
            DB::table('pathway_subject')->insert(array_map(
                fn ($p) => ['subject_id' => $id, 'pathway_id' => $p], $d['pathwayIds'] ?? []
            ));

            return $id;
        });

        Log::info('Subject saved', ['subject' => $id, 'status' => $status, 'by' => $request->user()->id]);

        return $id;
    }
}