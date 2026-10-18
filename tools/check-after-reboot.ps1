# MMG Queue: checks that everything came back after the server PC restarted.
# Read-only: it only looks, it changes nothing. Run it a few minutes after sign-in:
#   double-click check-after-reboot.bat (next to this file), or
#   powershell -ExecutionPolicy Bypass -File check-after-reboot.ps1

$ok = $true
function Check($label, [scriptblock]$test, $hint) {
    try { $r = & $test } catch { $r = $false }
    if ($r) { Write-Host ("  [OK]   " + $label) -ForegroundColor Green }
    else { Write-Host ("  [FAIL] " + $label) -ForegroundColor Red; Write-Host ("         " + $hint) -ForegroundColor Yellow; $script:ok = $false }
}
function Http($url) { (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 8).StatusCode -eq 200 }

Write-Host ""
Write-Host "MMG Queue - after-restart check  ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" -ForegroundColor Cyan
Write-Host ""

Check "Docker Desktop is running" { [bool](Get-Process "Docker Desktop" -ErrorAction SilentlyContinue) } `
    "Start Docker Desktop (Start menu). Its setting 'Start Docker Desktop when you sign in' should be on."

$names = @('mwc_queue_app', 'mwc_queue_mysql', 'mwc_queue_node', 'mwc_queue_scheduler', 'mwc_queue_meshcentral', 'mwc_queue_phpmyadmin')
$running = @()
try { $running = (wsl.exe -d Ubuntu -- docker ps --format '{{.Names}}') -split "`r?`n" } catch { }
foreach ($n in $names) {
    Check "Container $n is up" { $running -contains $n } `
        "Wait 2-3 minutes after sign-in and run this again. Still down: run docker-dev.bat in the project folder."
}

Check "Queue API answers (kiosk, staff, boards)" { Http "http://127.0.0.1:8023/api/kiosk/departments" } `
    "The app container may still be starting; wait a minute and run again."
Check "Web pages answer (Admin, kiosk, board)" { Http "http://127.0.0.1:5193/login" } `
    "The node container may still be installing/starting; wait a minute and run again."
Check "Wake-on-LAN relay answers" { Http "http://127.0.0.1:8025/health" } `
    "Run tools\wol-relay\start-wol-relay.bat once (its shortcut belongs in shell:startup)."
Check "MeshCentral answers (port 4430)" { $c = New-Object Net.Sockets.TcpClient; try { $c.ConnectAsync('127.0.0.1', 4430).Wait(5000) -and $c.Connected } finally { $c.Close() } } `
    "The meshcentral container may still be starting; wait a minute and run again."

Write-Host ""
if ($ok) { Write-Host "Everything is back. Kiosks and TVs reconnect on their own within a minute." -ForegroundColor Green }
else { Write-Host "Something is not back yet - see the yellow hints above." -ForegroundColor Red }
Write-Host ""
