<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;

class FinanceSeeder extends Seeder
{
    /**
     * php artisan db:seed --class=FinanceSeeder
     *
     * Reads FINANCE_NAME, FINANCE_EMAIL and FINANCE_PASSWORD from .env (through
     * config/portal.php). The finance officer signs in with this email.
     * Safe to run again: it updates the same account instead of creating a second one.
     * Delete FINANCE_PASSWORD from .env after the first run.
     */
    public function run(): void
    {
        $cfg = config('portal.finance');

        if (empty($cfg['email']) || empty($cfg['password'])) {
            $this->command->error('Set FINANCE_EMAIL and FINANCE_PASSWORD in .env first.');
            return;
        }

        $user = User::firstOrNew(['email' => $cfg['email']]);

        // Do not turn another person's account (for example the HOI) into finance.
        if ($user->exists && strcasecmp((string) $user->getRawOriginal('role'), 'finance') !== 0) {
            $this->command->error('FINANCE_EMAIL already belongs to a non-finance account. Use a different email.');
            return;
        }

        $user->name     = $cfg['name'];
        $user->password = $cfg['password']; // hashed by the cast

        $user->forceFill([
            'role'                 => 'Finance', // must be one of the users.role enum values
            'is_active'            => true,
            'must_change_password' => true,
        ])->save();

        $this->command->info("Finance account ready: {$user->email}");
    }
}