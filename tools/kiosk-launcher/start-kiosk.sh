#!/usr/bin/env bash
# ============================================================================
#  MMG Queue - kiosk launcher for Linux (Debian / Armbian, e.g. Orange Pi)
#  Same job as start-kiosk.bat on the Windows kiosks.
#
#  Opens the patient kiosk full screen in Chromium with:
#   - silent printing: tickets print straight to the CUPS DEFAULT printer
#     (add the ticket printer in CUPS, make it the default, print a test page first)
#   - no pinch-zoom or swipe-back on touch screens
#   - its own browser profile, so the pairing survives normal browsing/cache clears
#   - screen blanking / power saving off (X11 desktops)
#  and tells the kiosk this board's name, LAN IP and MAC (for pairing).
#  Also runs the power helper used by Auto shutdown (Admin -> Kiosks -> PC & remote).
#
#  Setup (as the desktop user, not root):
#    sudo apt install chromium curl cups
#    copy this file to ~/mmg/start-kiosk.sh, check SERVER below, then
#    chmod +x ~/mmg/start-kiosk.sh
#    ~/mmg/start-kiosk.sh pair        -> shows a pairing code; add it in Admin -> Kiosks -> Add kiosk
#    ~/mmg/start-kiosk.sh autostart   -> starts the kiosk at every desktop login
#  Auto shutdown needs power-off without a password (Debian asks for one by default):
#    echo "$USER ALL=(root) NOPASSWD: /sbin/poweroff, /usr/sbin/poweroff" | sudo tee /etc/sudoers.d/mmg-poweroff
#    sudo chmod 440 /etc/sudoers.d/mmg-poweroff
#  Orange Pi boards can't be woken over the network (Auto wake): leave it off; they start
#  when power is applied (use a timer plug, or keep the board on — ~2-3 W).
#  Close the kiosk: Alt+F4 (keyboard). Cancel a pending scheduled shutdown: pkill -f mmg-power-wait
# ============================================================================

SERVER="192.168.30.204"
PROFILE="$HOME/.config/mmg-kiosk"
SELF="$(readlink -f "$0")"

if [ "$1" = "autostart" ]; then
  mkdir -p "$HOME/.config/autostart"
  cat > "$HOME/.config/autostart/mmg-kiosk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=MMG Queue Kiosk
Exec=$SELF
X-GNOME-Autostart-enabled=true
EOF
  echo "Kiosk will start at login: $HOME/.config/autostart/mmg-kiosk.desktop"
  exit 0
fi

BROWSER="$(command -v chromium || command -v chromium-browser || command -v google-chrome)"
if [ -z "$BROWSER" ]; then
  echo "Chromium not found. Install it:  sudo apt install chromium" >&2
  exit 1
fi

# LAN IP + MAC of the interface with the default route
DEV="$(ip route show default 2>/dev/null | awk '{print $5; exit}')"
IP=""; MAC=""
if [ -n "$DEV" ]; then
  IP="$(ip -4 -o addr show dev "$DEV" | awk '{print $4}' | cut -d/ -f1 | head -n1)"
  MAC="$(tr 'a-f' 'A-F' < "/sys/class/net/$DEV/address" 2>/dev/null)"
fi
HOST="$(hostname)"

URL="http://$SERVER:5193/kiosk?launcher=1&host=$HOST&ip=$IP&mac=$MAC"
[ "$1" = "pair" ] && URL="$URL&pair=1"

# Keep the screen on (X11). Wayland desktops: turn blanking off in the desktop's settings.
if command -v xset >/dev/null 2>&1 && [ -n "$DISPLAY" ]; then
  xset s off; xset s noblank; xset -dpms
fi

# Wait for the queue server before opening the browser (it can take minutes after a
# power cut). Checks every 5 s for up to 10 minutes, then opens the browser anyway.
for _ in $(seq 1 120); do
  curl -fsS -m 5 -o /dev/null "http://$SERVER:8023/api/kiosk/departments" && break
  sleep 5
done

# Power helper for Auto shutdown: asks the server once a minute. When due, waits the
# warning time and powers off. Only one copy runs (flock). Needs permission to power off:
# a desktop user usually has it (systemctl poweroff); if not, see the sudo line below.
if [ -n "$MAC" ]; then
  (
    flock -n 9 || exit 0
    while true; do
      R="$(curl -fsS -m 15 -H 'Accept: application/json' --data-urlencode "mac=$MAC" "http://$SERVER:8023/api/device/power-check" 2>/dev/null)"
      if echo "$R" | grep -q '"shutdown":true'; then
        SEC="$(echo "$R" | sed -n 's/.*"warning_sec":\([0-9]*\).*/\1/p')"
        command -v notify-send >/dev/null 2>&1 && notify-send "MMG Queue" "This kiosk will shut down in $(( (${SEC:-120} + 59) / 60 )) minutes (scheduled)."
        bash -c "exec -a mmg-power-wait sleep ${SEC:-120}" && {
          sudo -n /sbin/poweroff 2>/dev/null || systemctl poweroff   # sudoers rule: see Setup above
        }
      fi
      sleep 60
    done
  ) 9>"/tmp/mmg-power-helper.lock" >/dev/null 2>&1 &
fi

# After a power cut Chromium would show "Restore pages?": mark the last exit as clean.
PREFS="$PROFILE/Default/Preferences"
if [ -f "$PREFS" ]; then
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "$PREFS"
fi

exec "$BROWSER" --kiosk --kiosk-printing --disable-pinch --overscroll-history-navigation=0 \
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  --noerrdialogs --disable-session-crashed-bubble --disable-infobars --no-first-run \
  --password-store=basic --disable-features=Translate --check-for-update-interval=31536000 \
  --user-data-dir="$PROFILE" "$URL"
