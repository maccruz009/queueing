<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

/**
 * Switches off users whose employee HR has marked inactive or suspended, no longer has,
 * or has given to someone else; their sign-ins end at once. Never switches anyone back
 * on: an administrator decides that.
 */
class SyncHrEmployees extends Command
{
    protected $signature = 'queue:sync-hr-employees';

    protected $description = 'Disable users whose HR employee is inactive, suspended or gone';

    private const REASONS = ['inactive' => 'Inactive in HR', 'suspended' => 'Suspended in HR'];

    public function handle(HrClient $hr): int
    {
        $disabled = 0;

        foreach (User::query()->whereNotNull('hr_user_id')->where('is_active', true)->orderBy('id')->get() as $user) {
            try {
                $employee = $hr->employee($user->username);
            } catch (HrUnreachable $e) {
                Log::warning('HR employee sync stopped: HR unreachable', ['error' => $e->getMessage(), 'disabled_so_far' => $disabled]);
                $this->warn("Can't reach HR; stopped. Disabled {$disabled} before that.");

                return self::FAILURE;
            }

            $reason = match (true) {
                $employee === null => 'Not found in HR',
                (int) ($employee['user_id'] ?? 0) !== (int) $user->hr_user_id => 'Employee ID now belongs to someone else in HR',
                default => self::REASONS[$employee['status'] ?? ''] ?? null,
            };

            if ($reason) {
                $user->update(['is_active' => false, 'disabled_reason' => $reason]);
                $user->tokens()->delete();
                $disabled++;
            } elseif (is_string($employee['full_name'] ?? null) && $employee['full_name'] !== '' && $employee['full_name'] !== $user->name) {
                $user->update(['name' => $employee['full_name']]);
            }
        }

        $this->info("HR sync done. Disabled {$disabled}.");

        return self::SUCCESS;
    }
}
