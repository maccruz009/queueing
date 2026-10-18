<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\BoardController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\DepartmentController;
use App\Http\Controllers\DisplayController;
use App\Http\Controllers\DisplayDeviceController;
use App\Http\Controllers\FlowController;
use App\Http\Controllers\KioskController;
use App\Http\Controllers\MediaController;
use App\Http\Controllers\PlaylistController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\ServicePointController;
use App\Http\Controllers\SettingController;
use App\Http\Controllers\HrEmployeeController;
use App\Http\Controllers\StaffController;
use App\Http\Controllers\TicketController;
use App\Http\Controllers\UserController;
use Illuminate\Support\Facades\Route;

Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');

// TV display boards — public, no login.
Route::get('/board', [BoardController::class, 'show']);
// Live patient-flow screen — public, read-only, ticket numbers only.
Route::get('/flow', [FlowController::class, 'show']);

// TV board devices — no user login; paired boards authenticate with X-Display-Token.
Route::post('/device/pair', [DisplayDeviceController::class, 'requestPairing'])->middleware('throttle:device-pair');
Route::get('/device/pair/{pollToken}', [DisplayDeviceController::class, 'pollPairing'])->middleware('throttle:device-poll');
Route::post('/device/heartbeat', [DisplayDeviceController::class, 'heartbeat'])->middleware('throttle:device-heartbeat');
// The TV/kiosk PC's power helper (tools/power-helper), outside Chrome: identified by its MAC.
Route::post('/device/power-check', [DisplayDeviceController::class, 'powerCheck'])->middleware('throttle:device-power');

// Patient kiosk — public, no login.
Route::get('/kiosk/departments', [KioskController::class, 'departments']);
Route::post('/kiosk/tickets', [KioskController::class, 'issue'])->middleware('throttle:kiosk-issue');

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/me', [AuthController::class, 'me']);
    Route::put('/me/password', [AuthController::class, 'changePassword']);

    Route::middleware('role:staff')->prefix('staff')->group(function () {
        Route::get('/console', [StaffController::class, 'console']);
        Route::put('/open', [StaffController::class, 'setOpen']);
        Route::post('/call', [StaffController::class, 'call']);
        Route::post('/recall', [StaffController::class, 'recall']);
        Route::post('/skip', [StaffController::class, 'skip']);
        Route::post('/done', [StaffController::class, 'done']);
        Route::post('/transfer', [StaffController::class, 'transfer']);
        Route::post('/done/{ticket}/transfer', [StaffController::class, 'transferDone']); // fix a wrong Done
    });

    Route::middleware('role:admin')->group(function () {
        Route::get('/dashboard', [DashboardController::class, 'index']);
        Route::get('/reports/summary', [ReportController::class, 'summary']);
        Route::get('/reports/tickets', [ReportController::class, 'tickets']);

        Route::get('/tickets/find', [TicketController::class, 'find']);
        Route::post('/tickets/{ticket}/move', [TicketController::class, 'move']);

        Route::get('/settings', [SettingController::class, 'show']);
        Route::put('/settings', [SettingController::class, 'update']);

        Route::get('/departments', [DepartmentController::class, 'index']);
        Route::post('/departments', [DepartmentController::class, 'store']);
        Route::patch('/departments/{department}', [DepartmentController::class, 'update']);

        Route::post('/departments/{department}/service-points', [ServicePointController::class, 'store']);
        Route::patch('/service-points/{servicePoint}', [ServicePointController::class, 'update']);
        Route::delete('/service-points/{servicePoint}', [ServicePointController::class, 'destroy']);

        Route::get('/displays', [DisplayController::class, 'index']);
        Route::post('/displays', [DisplayController::class, 'store']);
        Route::post('/displays/wake-offline', [DisplayController::class, 'wakeOffline']);
        Route::get('/displays/pairing/{code}', [DisplayController::class, 'lookupPairing']);
        Route::patch('/displays/{display}', [DisplayController::class, 'update']);
        Route::delete('/displays/{display}', [DisplayController::class, 'destroy']);
        Route::get('/displays/{display}/events', [DisplayController::class, 'events']);
        Route::post('/displays/{display}/pair', [DisplayController::class, 'repair']);
        Route::post('/displays/{display}/wake', [DisplayController::class, 'wake']);
        Route::post('/displays/{display}/command', [DisplayController::class, 'command']);

        Route::get('/media', [MediaController::class, 'index']);
        Route::post('/media', [MediaController::class, 'store']);
        Route::delete('/media/{media}', [MediaController::class, 'destroy']);

        Route::get('/playlists', [PlaylistController::class, 'index']);
        Route::post('/playlists', [PlaylistController::class, 'store']);
        Route::put('/playlists/{playlist}', [PlaylistController::class, 'update']);
        Route::delete('/playlists/{playlist}', [PlaylistController::class, 'destroy']);

        Route::get('/hr/employees', [HrEmployeeController::class, 'index']);
        Route::get('/users', [UserController::class, 'index']);
        Route::post('/users', [UserController::class, 'store']);
        Route::patch('/users/{user}', [UserController::class, 'update']);
        Route::put('/users/{user}/password', [UserController::class, 'password']);
        Route::delete('/users/{user}', [UserController::class, 'destroy']);
    });
});
