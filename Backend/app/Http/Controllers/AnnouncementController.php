<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

/**
 * Announcements for staff.
 *
 *   GET    /announcements              the feed this user may see (newest first, pinned handled by the UI)
 *   POST   /announcements              post one
 *   POST   /announcements/read-all     mark everything visible as read
 *   POST   /announcements/{id}/read    mark one as read
 *   DELETE /announcements/{id}         delete (HOI/Deputy any, others their own)
 *
 * Who sees what
 *   HOI / Deputy : everything
 *   Teacher      : school-wide, staff-only, classes they teach this year, and their own posts
 * Who may post
 *   HOI / Deputy : school, staff or any class; may pin
 *   Teacher      : only to classes they teach
 */
class AnnouncementController extends Controller
{
    private const FEED_LIMIT = 200;

    private function authUser(Request $request): object
    {
        $user = $request->user();
        abort_unless($user, 401, 'Your session has ended. Please sign in again.');
        abort_unless(in_array(strtoupper((string) $user->role), ['HOI', 'DEPUTY', 'TEACHER'], true), 403, 'Announcements are for staff.');

        return $user;
    }

    private function isAdmin(object $user): bool
    {
        return in_array(strtoupper((string) $user->role), ['HOI', 'DEPUTY'], true);
    }

    /** Stream ids this teacher is assigned to in the current year. */
    private function myStreamIds(object $user): array
    {
        $profileId = DB::table('staff_profiles')->where('user_id', $user->id)->value('id');
        $yearId = DB::table('academic_years')->where('is_current', 1)->value('id');
        if (! $profileId || ! $yearId) {
            return [];
        }

        return DB::table('teaching_assignments')->where('staff_profile_id', $profileId)->where('academic_year_id', $yearId)
            ->distinct()->pluck('stream_id')->map(fn ($i) => (int) $i)->all();
    }

    /* ---------- GET /announcements ---------- */

    public function index(Request $request): JsonResponse
    {
        $user = $this->authUser($request);
        $admin = $this->isAdmin($user);
        $mine = $admin ? [] : $this->myStreamIds($user);

        $rows = DB::table('announcements as a')
            ->leftJoin('streams as s', 's.id', '=', 'a.stream_id')
            ->leftJoin('grades as g', 'g.id', '=', 's.grade_id')
            ->leftJoin('announcement_reads as r', fn ($j) => $j->on('r.announcement_id', '=', 'a.id')->where('r.user_id', '=', $user->id))
            ->when(! $admin, fn ($q) => $q->where(function ($w) use ($user, $mine) {
                $w->whereIn('a.audience', ['school', 'staff'])->orWhere('a.author_id', $user->id);
                if ($mine) {
                    $w->orWhere(fn ($c) => $c->where('a.audience', 'class')->whereIn('a.stream_id', $mine));
                }
            }))
            ->orderByDesc('a.created_at')->orderByDesc('a.id')
            ->limit(self::FEED_LIMIT)
            ->get(['a.*', 's.name as stream_name', 'g.level as grade_level', 'r.read_at']);

        $authors = $this->authors($rows->pluck('author_id')->unique()->all());

        return response()->json([
            'announcements' => $rows->map(fn ($a) => $this->present($a, $authors[$a->author_id] ?? null))->values(),
        ]);
    }

    /* ---------- POST /announcements ---------- */

    public function store(Request $request): JsonResponse
    {
        $user = $this->authUser($request);
        $admin = $this->isAdmin($user);

        $d = $request->validate([
            'title'     => ['required', 'string', 'max:120'],
            'body'      => ['required', 'string', 'max:1000'],
            'audience'  => ['required', 'in:school,staff,class'],
            'streamId'  => ['nullable', 'integer', 'exists:streams,id'],
            'priority'  => ['nullable', 'in:normal,important,urgent'],
            'pinned'    => ['nullable', 'boolean'],
        ]);

        if ($d['audience'] === 'class' && empty($d['streamId'])) {
            throw ValidationException::withMessages(['streamId' => 'Choose which class this is for.']);
        }
        if (! $admin) {
            abort_unless($d['audience'] === 'class', 403, 'Teachers can only post to the classes they teach.');
            abort_unless(in_array((int) $d['streamId'], $this->myStreamIds($user), true), 403, 'You do not teach that class.');
        }

        $id = DB::table('announcements')->insertGetId([
            'title'      => trim($d['title']),
            'body'       => trim($d['body']),
            'audience'   => $d['audience'],
            'stream_id'  => $d['audience'] === 'class' ? (int) $d['streamId'] : null,
            'priority'   => $d['priority'] ?? 'normal',
            'pinned'     => $admin && ! empty($d['pinned']),
            'author_id'  => $user->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // The author has obviously read their own post.
        DB::table('announcement_reads')->insertOrIgnore(['announcement_id' => $id, 'user_id' => $user->id, 'read_at' => now()]);

        return response()->json(['message' => 'Announcement posted.', 'id' => (string) $id], 201);
    }

    /* ---------- reads ---------- */

    public function markRead(Request $request, int $id): JsonResponse
    {
        $user = $this->authUser($request);
        abort_unless(DB::table('announcements')->where('id', $id)->exists(), 404, 'Announcement not found.');
        DB::table('announcement_reads')->insertOrIgnore(['announcement_id' => $id, 'user_id' => $user->id, 'read_at' => now()]);

        return response()->json(['ok' => true]);
    }

    public function markAllRead(Request $request): JsonResponse
    {
        $user = $this->authUser($request);
        $admin = $this->isAdmin($user);
        $mine = $admin ? [] : $this->myStreamIds($user);

        $ids = DB::table('announcements as a')
            ->when(! $admin, fn ($q) => $q->where(function ($w) use ($user, $mine) {
                $w->whereIn('a.audience', ['school', 'staff'])->orWhere('a.author_id', $user->id);
                if ($mine) {
                    $w->orWhere(fn ($c) => $c->where('a.audience', 'class')->whereIn('a.stream_id', $mine));
                }
            }))->pluck('a.id');

        $now = now();
        foreach ($ids->chunk(200) as $chunk) {
            DB::table('announcement_reads')->insertOrIgnore(
                $chunk->map(fn ($i) => ['announcement_id' => $i, 'user_id' => $user->id, 'read_at' => $now])->all()
            );
        }

        return response()->json(['ok' => true]);
    }

    /* ---------- DELETE /announcements/{id} ---------- */

    public function destroy(Request $request, int $id): JsonResponse
    {
        $user = $this->authUser($request);
        $a = DB::table('announcements')->where('id', $id)->first();
        abort_unless($a, 404, 'Announcement not found.');
        abort_unless($this->isAdmin($user) || (int) $a->author_id === (int) $user->id, 403, 'You can only delete your own announcements.');

        DB::transaction(function () use ($id) {
            DB::table('announcement_reads')->where('announcement_id', $id)->delete();
            DB::table('announcements')->where('id', $id)->delete();
        });

        return response()->json(['message' => 'Announcement deleted.']);
    }

    /* ---------- helpers ---------- */

    /** userId => ['name', 'role'], tolerant of whichever name columns the users table has. */
    private function authors(array $ids): array
    {
        if (! $ids) {
            return [];
        }
        $cols = Schema::getColumnListing('users');

        return DB::table('users')->whereIn('id', $ids)->get()->mapWithKeys(function ($u) use ($cols) {
            $row = (array) $u;
            $name = $row['name'] ?? $row['full_name'] ?? null;
            if (! $name && (isset($row['first_name']) || isset($row['last_name']))) {
                $name = trim(($row['first_name'] ?? '').' '.($row['last_name'] ?? ''));
            }
            $name = $name ?: ($row['email'] ?? null) ?: 'Staff member';

            return [$u->id => ['name' => $name, 'role' => $this->roleLabel((string) ($row['role'] ?? ''))]];
        })->all();
    }

    private function roleLabel(string $role): string
    {
        return match (strtoupper($role)) {
            'HOI' => 'Head of Institution',
            'DEPUTY' => 'Deputy',
            'TEACHER' => 'Teacher',
            default => ucfirst(strtolower($role)),
        };
    }

    private function present(object $a, ?array $author): array
    {
        return [
            'id'         => (string) $a->id,
            'title'      => $a->title,
            'body'       => $a->body,
            'audience'   => $a->audience,
            'streamId'   => $a->stream_id ? (int) $a->stream_id : null,
            'className'  => $a->stream_name ? "Grade {$a->grade_level} {$a->stream_name}" : null,
            'priority'   => $a->priority,
            'pinned'     => (bool) $a->pinned,
            'authorId'   => (string) $a->author_id,
            'authorName' => $author['name'] ?? 'Staff member',
            'authorRole' => $author['role'] ?? null,
            'createdAt'  => \Illuminate\Support\Carbon::parse($a->created_at)->toIso8601String(),
            'readByMe'   => $a->read_at !== null,
        ];
    }
}