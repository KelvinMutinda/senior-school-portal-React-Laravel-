<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const COLUMNS = [
        'short_name', 'department_id', 'description', 'status', 'levels', 'terms', 'streams',
        'lessons_per_week', 'double_lessons', 'lead_staff_profile_id', 'grade_scale',
        'weight_cat', 'weight_project', 'weight_exam', 'ai_enabled', 'ai_pause_during_exams',
        'effective_term', 'approver_note',
    ];

    public function up(): void
    {
        Schema::table('subjects', function (Blueprint $t) {
            $t->string('short_name', 12)->nullable();
            $t->foreignId('department_id')->nullable()->constrained('departments')->nullOnDelete();
            $t->text('description')->nullable();
            $t->string('status', 10)->default('active');
            $t->json('levels')->nullable();
            $t->json('terms')->nullable();
            $t->json('streams')->nullable();
            $t->unsignedTinyInteger('lessons_per_week')->nullable();
            $t->boolean('double_lessons')->default(false);
            $t->foreignId('lead_staff_profile_id')->nullable()->constrained('staff_profiles')->nullOnDelete();
            $t->string('grade_scale', 20)->nullable();
            $t->unsignedTinyInteger('weight_cat')->default(30);
            $t->unsignedTinyInteger('weight_project')->default(0);
            $t->unsignedTinyInteger('weight_exam')->default(70);
            $t->boolean('ai_enabled')->default(true);
            $t->boolean('ai_pause_during_exams')->default(true);
            $t->string('effective_term', 30)->nullable();
            $t->text('approver_note')->nullable();
        });

        // Subjects already switched off are shown as archived.
        DB::table('subjects')->where('is_active', 0)->update(['status' => 'archived']);
    }

    public function down(): void
    {
        Schema::table('subjects', function (Blueprint $t) {
            $t->dropForeign(['department_id']);
            $t->dropForeign(['lead_staff_profile_id']);
            $t->dropColumn(self::COLUMNS);
        });
    }
};