<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The announcements table already exists. This adds the columns the
 * AnnouncementController needs and creates the read-tracking table if missing.
 */
return new class extends Migration
{
    public function up(): void
    {
        $add = function (string $col, callable $def) {
            if (! Schema::hasColumn('announcements', $col)) {
                Schema::table('announcements', fn (Blueprint $t) => $def($t));
            }
        };

        $add('priority',  fn ($t) => $t->string('priority', 20)->default('normal'));
        $add('pinned',    fn ($t) => $t->boolean('pinned')->default(false));
        $add('author_id', fn ($t) => $t->unsignedBigInteger('author_id')->nullable());
        $add('stream_id', fn ($t) => $t->unsignedBigInteger('stream_id')->nullable());
        $add('audience',  fn ($t) => $t->string('audience', 20)->default('school'));

        if (! Schema::hasTable('announcement_reads')) {
            Schema::create('announcement_reads', function (Blueprint $t) {
                $t->unsignedBigInteger('announcement_id');
                $t->unsignedBigInteger('user_id');
                $t->timestamp('read_at')->nullable();
                $t->primary(['announcement_id', 'user_id']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('announcement_reads');

        Schema::table('announcements', function (Blueprint $t) {
            foreach (['priority', 'pinned'] as $col) {
                if (Schema::hasColumn('announcements', $col)) {
                    $t->dropColumn($col);
                }
            }
        });
    }
};