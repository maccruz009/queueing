<?php

namespace Tests\Feature;

use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class HrClientTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['hr.url' => 'http://hr.test/api', 'hr.key' => 'k']);
    }

    public function test_employee_search_sends_the_key_and_returns_slim_rows(): void
    {
        Http::fake(['hr.test/api/external/employees*' => Http::response(['data' => [[
            'id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier',
            'department_name' => 'Dietary', 'status' => 'active', 'contact_number' => '0917', 'email' => 'j@example.com',
        ]], 'total' => 1])]);

        $rows = app(HrClient::class)->employees('azul');

        $this->assertSame([['employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier', 'department_name' => 'Dietary']], $rows);
        Http::assertSent(fn ($r) => $r->hasHeader('X-Api-Key', 'k') && $r['status'] === 'active' && $r['search'] === 'azul' && (int) $r['per_page'] === 15);
    }

    public function test_employee_search_throws_when_hr_is_down_or_answers_badly(): void
    {
        Http::fake(['*' => Http::response('oops', 500)]);
        $this->expectException(HrUnreachable::class);
        app(HrClient::class)->employees('azul');
    }

    public function test_employee_is_fetched_by_employee_id(): void
    {
        Http::fake(['hr.test/api/external/employees/2017-071' => Http::response(['id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'status' => 'active'])]);

        $this->assertSame(7, app(HrClient::class)->employee('2017-071')['user_id']);
    }

    public function test_unknown_employee_is_null(): void
    {
        Http::fake(['*' => Http::response(['message' => 'Employee not found.'], 404)]);
        $this->assertNull(app(HrClient::class)->employee('0000-000'));
    }

    public function test_a_404_that_is_not_hrs_answer_is_treated_as_unreachable(): void
    {
        // Wrong HR_API_URL, a renamed route or another app on the port must not read as "employee gone".
        Http::fake(['*' => Http::response('<h1>Not Found</h1>', 404)]);
        $this->expectException(HrUnreachable::class);
        app(HrClient::class)->employee('2017-071');
    }

    public function test_employee_lookup_throws_on_bad_answers_and_outages(): void
    {
        Http::fake([
            'hr.test/api/external/employees/a' => Http::response('oops', 500),
            'hr.test/api/external/employees/b' => Http::response(['no' => 'id']),
            'hr.test/api/external/employees/c' => fn () => throw new ConnectionException('down'),
        ]);

        foreach (['a', 'b', 'c'] as $id) {
            try {
                app(HrClient::class)->employee($id);
                $this->fail("Expected HrUnreachable for {$id}");
            } catch (HrUnreachable) {
                $this->addToAssertionCount(1);
            }
        }
    }
}
