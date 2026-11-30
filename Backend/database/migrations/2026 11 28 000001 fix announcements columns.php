<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** The announcements table already existed with fewer columns. Adds whatever the controller needs. */
return new class extends Migration
{
    public function up(): void
    {
        $add = fn (string $col, callable $def) => Schema::hasColumn('announcements', $col)
            ?: Schema::table('announcements', fn (Blueprint $t) => $def($t));

        $add('title',     fn ($t) => $t->string('title', 120)->default(''));
        $add('body',      fn ($t) => $t->text('body')->nullable());
        $add('audience',  fn ($t) => $t->string('audience', 20)->default('school'));
        $add('stream_id', fn ($t) => $t->unsignedBigInteger('stream_id')->nullable());
        $add('priority',  fn ($t) => $t->string('priority', 20)->default('normal'));
        $add('pinned',    fn ($t) => $t->boolean('pinned')->default(false));
        $add('author_id', fn ($t) => $t->unsignedBigInteger('author_id')->nullable());
        $add('created_at', fn ($t) => $t->timestamp('created_at')->nullable());
        $add('updated_at', fn ($t) => $t->timestamp('updated_at')->nullable());
    }

    public function down(): void
    {
    }
};