# ============================================================================
#  MEDQ - flash the Staff console's taskbar button when a new patient joins the queue
#
#  Started (hidden) by staff-console.bat next to Chrome. No server access, no sign-in:
#  the Staff console page itself already blinks its title "(dot) N new patient(s)" while
#  staff are away and their window is Open (StaffPage.jsx). This script watches window
#  titles twice a second and, when it sees that blink, asks Windows to flash that window's
#  taskbar button orange until someone clicks the window (FlashWindowEx). It exits on its
#  own once the Staff console window has been closed.
#
#  Troubleshooting: run it by hand with a log file:
#    powershell -ExecutionPolicy Bypass -File flash-watch.ps1 -Log "%TEMP%\medq-flash.log"
# ============================================================================
param([string]$Log = '')

$Title = 'MEDQ Staff Console'
$Blink = '^' + [char]0x25CF + ' \d+ new patients?$' # the page's blinking title (dot = U+25CF)

function Write-Log([string]$m) { if ($Log) { Add-Content -Path $Log -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), $m) } }

# One watcher per signed-in user, even if the shortcut is opened twice.
$mutex = New-Object System.Threading.Mutex($false, 'Local\MEDQStaffFlashWatch')
if (-not $mutex.WaitOne(0)) { Write-Log 'Another watcher is already running.'; exit 0 }

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class MedqWin {
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder s, int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [StructLayout(LayoutKind.Sequential)]
    struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
    [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO info);

    // Visible top-level windows: handle -> title.
    public static Dictionary<IntPtr, string> Windows() {
        var list = new Dictionary<IntPtr, string>();
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h)) return true;
            var sb = new StringBuilder(256);
            if (GetWindowText(h, sb, sb.Capacity) > 0) list[h] = sb.ToString();
            return true;
        }, IntPtr.Zero);
        return list;
    }

    // FLASHW_ALL (3) | FLASHW_TIMERNOFG (12): flash the taskbar button until the window comes to the front.
    public static bool Flash(IntPtr hwnd) {
        var f = new FLASHWINFO();
        f.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
        f.hwnd = hwnd; f.dwFlags = 3 | 12; f.uCount = 0; f.dwTimeout = 0;
        return FlashWindowEx(ref f);
    }
}
"@

$seen = @{}      # Staff console windows we know (by handle)
$flashing = @{}  # windows already flashing; re-armed once staff have looked at them
$lastSeen = Get-Date
$started = Get-Date
Write-Log 'Watching for the Staff console.'

while ($true) {
    $now = Get-Date
    $front = [MedqWin]::GetForegroundWindow()
    foreach ($w in ([MedqWin]::Windows()).GetEnumerator()) {
        $isConsole = $w.Value -eq $Title
        $isBlink = $w.Value -match $Blink
        if (-not ($isConsole -or $isBlink)) { continue }
        if (-not $seen.ContainsKey($w.Key)) { $seen[$w.Key] = $true; Write-Log "Found the Staff console window ($($w.Key))." }
        $lastSeen = $now
        if ($w.Key -eq $front) { $flashing.Remove($w.Key); continue } # staff are looking at it
        if ($isBlink -and -not $flashing.ContainsKey($w.Key)) {
            $ok = [MedqWin]::Flash($w.Key)
            $flashing[$w.Key] = $true
            Write-Log "New patient: flashing the taskbar button ($($w.Value)); FlashWindowEx=$ok."
        }
    }
    # Exit after the console has been closed for 15 s (or never opened within 2 minutes).
    $gone = ($now - $lastSeen).TotalSeconds
    if (($seen.Count -and $gone -gt 15) -or (-not $seen.Count -and ($now - $started).TotalSeconds -gt 120)) {
        Write-Log 'Staff console closed; stopping.'
        break
    }
    Start-Sleep -Milliseconds 500
}
$mutex.ReleaseMutex()
