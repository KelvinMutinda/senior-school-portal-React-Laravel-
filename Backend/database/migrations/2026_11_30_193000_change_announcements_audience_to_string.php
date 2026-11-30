<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The announcements.audience column was created as an ENUM that does not allow
 * "class". The controller uses school, staff and class, so make it a plain string.
 * Existing values are kept as they are.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement("ALTER TABLE announcements MODIFY audience VARCHAR(20) NOT NULL DEFAULT 'school'");
    }

    public function down(): void
    {
    }
};