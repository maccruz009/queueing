# mwc_queueing: users come from the HR employee directory

Date: 2026-10-08 · Systems: mwc_queueing (consumer), mwc_hr (employee directory, unchanged) · Status: approved in conversation, awaiting written-spec review
Pattern: same as `mwc_pos/docs/superpowers/specs/2026-10-08-hr-directory-accounts-design.md`, adapted to queueing's token-based API.

## Goal

The queueing admin adds users by picking an HR employee, choosing a role and setting a password. Staff sign in with their employee ID. When HR marks an employee inactive or suspended (or removes them), their queueing account is switched off automatically and their sign-ins end. Nobody is switched back on automatically.

**Success looks like:**
- Admin → Users → Add user: search HR employees, pick one, role `admin` or `staff`, password; that person signs in with their employee ID.
- Signing in never contacts HR.
- An employee set to inactive/suspended in HR (or removed) is disabled in queueing within 15 minutes; their open sign-ins stop working immediately when that happens. They stay disabled until an admin re-ticks Active.
- `mac` (Mac Cruz, no HR employee record) remains a local admin.
- HR's key never reaches the browser.

## Decisions made

| Decision | Choice |
|---|---|
| How queueing reaches HR | Through the host: `http://host.docker.internal:8033/api` (HR publishes 8033). Queueing does **not** join `mwc_hr_default`: its service names (`app`, `mysql`, `node`, `scheduler`) are the same as HR's and would collide |
| Roles | Unchanged: `admin`, `staff` |
| Sign-in identifier | Employee ID (stored lowercase as `username`); `mac` for the local admin |
| Passwords | Local, set by the admin; no forced change |
| HR inactive/suspended/removed, or employee ID now belongs to another HR user | Disabled + tokens deleted, with a reason |
| HR reactivates someone | Stays disabled; admin re-ticks Active |
| `on_leave` | Not disabled |
| Existing accounts | Fresh start: delete all users except `mac` (user's choice, accepting that past calls lose the staff name and service points must be reassigned) |

## Backend (`backend/`)

### Settings
- New `config/hr.php`: `url` (`HR_API_URL`, default `http://host.docker.internal:8033/api`), `key` (`HR_API_KEY`), `timeout` (`HR_API_TIMEOUT`, default 5).
- `.env` / `.env.example`: `HR_API_URL`, `HR_API_KEY` (= mwc_hr's `EXTERNAL_API_KEY`).
- `docker-compose.yml`: `app` and `scheduler` get `extra_hosts: ["host.docker.internal:host-gateway"]`. Restart both after editing `.env`.

### HR client
- `App\Services\Hr\HrClient` with:
  - `employees(string $search, int $limit = 15): array` — `GET /external/employees?status=active&search=…&per_page=…`, returns rows `{employee_id, full_name, position, department_name}`.
  - `employee(string $employeeId): ?array` — `GET /external/employees/{employeeId}`; `null` on 404.
  - Both throw `App\Services\Hr\HrUnreachable` on connection failure or an unexpected answer. Header `X-Api-Key`.

### Data
- Migration on `users`: `hr_user_id` (unsigned bigint, nullable, unique), `disabled_reason` (string 100, nullable). Both fillable.

### Sign-in (`AuthController::login`)
- Field stays `username`; the value is lowercased and trimmed as today (the leading-`@` strip stays harmless).
- Wrong ID/password: unchanged message `Incorrect username or password.` and existing per-account lock.
- Correct password on an inactive account: `Your account is disabled. Ask an administrator.` (403). A wrong password on an inactive account still gets the generic message.

### Users API (admin only)
- `GET /api/hr/employees?q=` — new; proxies `HrClient::employees` (min 2 characters, otherwise `[]`); 503 `{message: "Can't reach HR right now."}` when HR is down.
- `GET /api/users` — adds `hr_user_id`, `disabled_reason` to each row.
- `POST /api/users` — body `employee_id`, `role` (`admin`|`staff`), `password` (min 8, `password_confirmation` required). Server re-fetches the employee:
  - HR unreachable → 422 on `employee_id`: `Can't reach HR right now, so the user wasn't added. Try again in a moment.`
  - not found, status `inactive`/`suspended`, or no `user_id` → 422 `employee_id`: `That employee is not active in HR.`
  - `hr_user_id` already linked, or the lowercase employee ID already used as a username → 422 `employee_id`: `{full_name} already has a queueing account.`
  - success → user with `hr_user_id`, `name` = HR `full_name`, `username` = lowercase employee ID, `is_active` = true; 201.
- `PATCH /api/users/{user}` (Active toggle) — unchanged, plus: setting active clears `disabled_reason`.
- `PUT /api/users/{user}/password`, `DELETE /api/users/{user}` — unchanged.

### Auto-disable
- Command `queue:sync-hr-employees`, scheduled `everyFifteenMinutes()->withoutOverlapping()` in `routes/console.php` (the existing `scheduler` container runs it).
- For each user with `hr_user_id` and `is_active`: `HrClient::employee(username)`.
  - 404 → `Not found in HR`; HR `user_id` ≠ `hr_user_id` → `Employee ID now belongs to someone else in HR`; `inactive` → `Inactive in HR`; `suspended` → `Suspended in HR`. Each: `is_active = false`, reason set, **all tokens deleted**.
  - Otherwise refresh `name` from `full_name` if changed.
  - HR unreachable → stop the run, log one warning, exit non-zero; users already checked keep their changes.
- Never re-enables. Local accounts (no `hr_user_id`) are skipped.

## Frontend (`frontend/src/`)
- `LoginPage.jsx`: label **Employee ID**; placeholder an example ID.
- `UsersPage.jsx`:
  - **Add user** replaces the name/username form: employee search (debounced, ≥2 characters, via `/api/hr/employees`), pick → card with name, employee ID, position; role; password + confirm. Errors under the field; the dialog stays open on any error, including HR unreachable.
  - List: HR / Local badge, employee ID (username), existing assignment and actions; a disabled user shows their `disabled_reason`.
- Copy follows the page's existing style; no other pages change.

## Fresh start (cutover; needs the user's go-ahead)
1. Choose a time outside clinic hours.
2. Dump the `mwc_queueing` database to `backups/`.
3. In one transaction: delete `personal_access_tokens` of users other than `mac`; delete all users except `mac`. Foreign keys already null `service_points.user_id`, `ticket_calls.user_id`, media `uploaded_by` and display `user_id`.
4. Show the user which service points are now unassigned; they re-add staff and reassign.

## Testing
- PHPUnit feature tests (queueing's existing test setup; never the real DB): sign-in by employee ID and the disabled message; add from HR (success, inactive, suspended, unknown, no user_id, duplicate link, ID already a username, HR down, validation, admin only); HR search endpoint (admin only, short query, HR down → 503, key not exposed); Active re-tick clears the reason; sync job (each reason, `on_leave` kept, name refresh, local accounts skipped, never re-enables, tokens deleted, outage stops with non-zero exit); schedule entry exists every 15 minutes.
- Existing suite keeps passing (tests that create users by name/username are updated to the new store contract).
- Live: from `mwc_queue_app` and `mwc_queue_scheduler`, HR answers through `host.docker.internal:8033`; `schedule:list` shows the sync; after cutover, add a real employee, sign in, assign a service point.

## Out of scope
- Changing a user's role after creation (unchanged: delete and re-add).
- Unassigning service points when someone is disabled.
- Per-system HR API keys.

## Risks
- **HR's port 8033 is published on all host interfaces**, so queueing depends on it staying published; if HR's compose changes the port, `HR_API_URL` must follow.
- **Cutover during clinic hours** would stop staff from calling tickets — hence the off-hours step.
- **Past calls lose staff names** — accepted by the user.
