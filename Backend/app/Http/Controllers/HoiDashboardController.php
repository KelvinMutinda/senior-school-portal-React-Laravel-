<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * GET /hoi/dashboard
 * The numbers shown at the top of the Head of Institution dashboard.
 * HOI and Deputy only. Tolerant of whichever table names the project uses.
 */
class HoiDashboardController extends Controller
{
    /** Learner statuses that should not be counted as enrolled. */
    private const LEFT = ['inactive', 'transferred', 'left', 'withdrawn', 'graduated'];

    public function show(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');
        abort_unless(in_array(strtoupper((string) $user->role), ['HOI', 'DEPUTY'], true), 403, 'This dashboard is for school leaders.');

        $learnersTable = $this->firstTable(['learners', 'learner_profiles', 'students']);
        $pathways = $this->pathways($learnersTable);

        return response()->json([
            'learners'  => $this->countLearners($learnersTable),
            'subjects'  => $this->countSubjects(),
            'pathways'  => $pathways,
        ]);
    }

    private function firstTable(array $names): ?string
    {
        foreach ($names as $n) {
            if (Schema::hasTable($n)) {
                return $n;
            }
        }

        return null;
    }

    private function countLearners(?string $table): int
    {
        if (! $table) {
            return 0;
        }
        $q = DB::table($table);
        if (Schema::hasColumn($table, 'status')) {
            $q->where(fn ($w) => $w->whereNull('status')->orWhereNotIn('status', self::LEFT));
        }

        return $q->count();
    }

    private function countSubjects(): int
    {
        if (! Schema::hasTable('subjects')) {
            return 0;
        }
        $q = DB::table('subjects');
        if (Schema::hasColumn('subjects', 'status')) {
            $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'archived'));
        }

        return $q->count();
    }

    /** Pathways from the database when a pathways table exists, otherwise the three CBE pathways. */
    private function pathways(?string $learnersTable): array
    {
        if (Schema::hasTable('pathways')) {
            $rows = DB::table('pathways')->get();
            $trackTable = $this->firstTable(['pathway_tracks', 'tracks']);
            $hasFk = $learnersTable && Schema::hasColumn($learnersTable, 'pathway_id');

            return $rows->map(function ($p) use ($trackTable, $learnersTable, $hasFk) {
                $row = (array) $p;
                $tracks = [];
                if ($trackTable && Schema::hasColumn($trackTable, 'pathway_id') && Schema::hasColumn($trackTable, 'name')) {
                    $tracks = DB::table($trackTable)->where('pathway_id', $p->id)->pluck('name')->all();
                }

                return [
                    'id'       => (string) $p->id,
                    'name'     => $row['name'] ?? 'Pathway',
                    'summary'  => $row['summary'] ?? $row['description'] ?? '',
                    'tracks'   => $tracks,
                    'learners' => $hasFk ? DB::table($learnersTable)->where('pathway_id', $p->id)->count() : null,
                ];
            })->values()->all();
        }

        $byColumn = $learnersTable && Schema::hasColumn($learnersTable, 'pathway');
        $count = fn (string $key) => $byColumn
            ? DB::table($learnersTable)->whereRaw('LOWER(pathway) LIKE ?', ['%'.$key.'%'])->count()
            : null;

        return [
            [
                'id' => 'stem', 'name' => 'STEM', 'summary' => 'Science, technology, engineering and mathematics.',
                'tracks' => ['Pure Sciences', 'Applied Sciences', 'Technical Engineering', 'Career and Technology Studies'],
                'learners' => $count('stem'),
            ],
            [
                'id' => 'social', 'name' => 'Social Sciences', 'summary' => 'Languages, humanities and business studies.',
                'tracks' => ['Languages and Literature', 'Humanities and Business Studies', 'Religious Studies'],
                'learners' => $count('social'),
            ],
            [
                'id' => 'arts', 'name' => 'Arts and Sports Science', 'summary' => 'Creative arts, performance and sports.',
                'tracks' => ['Music and Dance', 'Theatre and Film', 'Fine Art', 'Sports Science'],
                'learners' => $count('arts'),
            ],
        ];
    }
}