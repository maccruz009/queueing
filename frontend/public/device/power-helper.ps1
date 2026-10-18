# ============================================================================
#  MMG Queue - power helper (runs hidden on each TV / kiosk PC)
#
#  Auto shutdown (Admin -> Displays / Kiosks -> drawer -> PC & remote): the server can't
#  switch a PC off, so this asks it once a minute. When the schedule is due, Windows shows
#  a 2-minute warning and shuts down.
#
#  Started by start-board.bat / start-kiosk.bat, which download the latest copy of this
#  file from the queue server at every start (http://SERVER:5193/device/power-helper.ps1).
#  Only one copy runs at a time. Stop a pending shutdown at the PC with:  shutdown /a
# ============================================================================
param(
    [Parameter(Mandatory = $true)][string]$Server,
    [Parameter(Mandatory = $true)][string]$Mac
)

$mutex = New-Object System.Threading.Mutex($false, 'Local\MMGQueuePowerHelper')
if (-not $mutex.WaitOne(0)) { exit } # already running (launcher run twice)

$url = "http://${Server}:8023/api/device/power-check"

while ($true) {
    try {
        $r = Invoke-RestMethod -Method Post -Uri $url -Body @{ mac = $Mac } -Headers @{ Accept = 'application/json' } -TimeoutSec 15
        if ($r.shutdown) {
            $sec = [int]$r.warning_sec
            $min = [math]::Max(1, [math]::Round($sec / 60))
            shutdown.exe /s /t $sec /d p:0:0 /c "This PC will shut down in $min minutes (scheduled by MMG Queue)."
        }
    } catch {
        # Server down or restarting: try again next minute.
    }
    Start-Sleep -Seconds 60
}
