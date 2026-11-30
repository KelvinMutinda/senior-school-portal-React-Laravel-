<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('announcements')) {
            Schema::create('announcements', function (Blueprint $t) {
                $t->id();
                $t->string('title', 120);
                $t->text('body');
                $t->enum('audience', ['school', 'staff', 'class'])->default('school');
                $t->unsignedBigInteger('stream_id')->nullable();   // set when audience = class
                $t->enum('priority', ['normal', 'important', 'urgent'])->default('normal');
                $t->boolean('pinned')->default(false);
                $t->unsignedBigInteger('author_id');                // users.id
                $t->timestamps();
                $t->index(['audience', 'stream_id']);
                $t->index('created_at');
            });
        }

        if (! Schema::hasTable('announcement_reads')) {
            Schema::create('announcement_reads', function (Blueprint $t) {
                $t->unsignedBigInteger('announcement_id');
                $t->unsignedBigInteger('user_id');
                $t->timestamp('read_at')->useCurrent();
                $t->primary(['announcement_id', 'user_id']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('announcement_reads');
        Schema::dropIfExists('announcements');
    }
};