<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\TicketIssuer;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use PDO;
use Throwable;
use Tests\TestCase;

/**
 * Spec case 9: two windows press Call Next at the same instant on [P1, R1] →
 * one gets P1, the other R1, never the same ticket.
 *
 * Needs real row locks, so this runs against MariaDB (not the in-memory sqlite
 * the other tests use), in a throwaway database, with two forked processes.
 */
class ConcurrentCallTest extends TestCase
{
    private const TEST_DB = 'mwc_queueing_test';

    private const CONN = 'concurrency';

    private const ROUNDS = 5;

    protected function setUp(): void
    {
        parent::setUp();

        if (! function_exists('pcntl_fork') || ! function_exists('posix_kill')) {
            $this->markTestSkipped('Needs the pcntl and posix extensions (run inside the app container).');
        }

        $base = config('database.connections.mysql');
        try {
            $pdo = new PDO("mysql:host={$base['host']};port={$base['port']}", $base['username'], $base['password']);
            $pdo->exec('CREATE DATABASE IF NOT EXISTS `'.self::TEST_DB.'`');
        } catch (Throwable $e) {
            $this->markTestSkipped('MariaDB not reachable: '.$e->getMessage());
        }

        config([
            'database.connections.'.self::CONN => ['database' => self::TEST_DB] + $base,
            'database.default' => self::CONN,
        ]);

        // Hard guard: never let migrate:fresh touch anything but the throwaway DB.
        $this->assertSame(self::TEST_DB, DB::connection(self::CONN)->getDatabaseName());
        Artisan::call('migrate:fresh', ['--database' => self::CONN, '--force' => true]);
    }

    protected function tearDown(): void
    {
        if (config('database.default') === self::CONN) {
            DB::connection(self::CONN)->statement('DROP DATABASE IF EXISTS `'.self::TEST_DB.'`');
            DB::purge(self::CONN);
        }
        parent::tearDown();
    }

    public function test_two_windows_calling_at_the_same_instant_never_share_a_ticket(): void
    {
        $dept = Department::create(['code' => 'OPD', 'name' => 'OPD', 'unit_label' => 'Window']);
        $users = collect([1, 2])->map(function (int $n) use ($dept) {
            $user = User::create(['name' => "Staff $n", 'username' => "staff$n", 'password' => 'secret1', 'role' => 'staff', 'is_active' => true]);
            $dept->servicePoints()->create(['number' => $n, 'user_id' => $user->id, 'is_open' => true]);

            return $user;
        });
        $issuer = app(TicketIssuer::class);

        for ($round = 1; $round <= self::ROUNDS; $round++) {
            Ticket::query()->where('status', 'serving')->update(['status' => 'done', 'completed_at' => now()]);
            $p = $issuer->issue($dept, 'senior', now()->subSeconds(20));   // P1 arrives first
            $r = $issuer->issue($dept, 'regular', now()->subSeconds(10));  // then R1

            $results = $this->callSimultaneously($users->all());

            sort($results);
            $expected = [$p->number, $r->number];
            sort($expected);
            $this->assertSame($expected, $results, "Round $round: each window must get a different ticket");
            $this->assertSame(2, Ticket::query()->where('status', 'serving')->count());
        }
    }

    /** Fork one process per user; all press Call Next at the same moment. */
    private function callSimultaneously(array $users): array
    {
        DB::disconnect(self::CONN); // children must not share the parent's socket
        $go = microtime(true) + 0.5;
        $files = $pids = [];

        foreach ($users as $i => $user) {
            $files[$i] = tempnam(sys_get_temp_dir(), 'call');
            $pid = pcntl_fork();
            if ($pid === 0) {
                try {
                    DB::purge(self::CONN);
                    $point = $user->servicePoint()->first();
                    while (microtime(true) < $go) {
                        usleep(200);
                    }
                    $ticket = app(QueueDesk::class)->call($point, $user);
                    file_put_contents($files[$i], $ticket->number);
                } catch (Throwable $e) {
                    file_put_contents($files[$i], 'ERROR: '.$e->getMessage());
                }
                posix_kill(getmypid(), SIGKILL); // skip PHPUnit's shutdown handlers in the child
            }
            $pids[] = $pid;
        }

        foreach ($pids as $pid) {
            pcntl_waitpid($pid, $status);
        }

        return array_map(function (string $file) {
            $out = (string) file_get_contents($file);
            unlink($file);

            return $out;
        }, $files);
    }
}
