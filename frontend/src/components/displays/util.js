import { timeOf } from '../../format'

/** MeshCentral (docker-compose service `meshcentral`) runs on the same server as the app. */
export const MESH_URL = `https://${window.location.hostname}:4430`

export const LIVE = ['online', 'no-sound', 'stale']
export const GROUPS = {
  Online: ['online', 'no-sound'],
  Offline: ['offline', 'failed'],
  Attention: ['no-sound', 'stale', 'failed'],
}

export const CHECKLIST = [
  ['wol', 'Wake on LAN enabled in BIOS'],
  ['ac', '“Restore on AC power loss” = On'],
  ['nic', 'NIC power options set'],
  ['fast', 'Fast Startup off'],
  ['sleep', 'Sleep and display-off set to Never'],
  ['kiosk', 'Chrome kiosk shortcut installed'],
  ['mesh', 'MeshCentral agent installed'],
]

export const KIOSK_CHECKLIST = [...CHECKLIST, ['printer', 'Ticket printer is the Windows default printer; test print done']]

/** "Today 7:02 AM" · "Yesterday 6:02 PM" · "Sep 27, 2:22 PM" · "Never" */
export function relTime(iso) {
  if (!iso) return 'Never'
  const d = new Date(iso)
  const diffSec = (Date.now() - d.getTime()) / 1000
  if (diffSec < 15) return 'Just now'
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const day = new Date(d); day.setHours(0, 0, 0, 0)
  const days = Math.round((today - day) / 86400000)
  if (days === 0) return `Today ${timeOf(d)}`
  if (days === 1) return `Yesterday ${timeOf(d)}`
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${timeOf(d)}`
}

export function uptime(sec) {
  if (sec == null) return '—'
  const m = Math.floor(sec / 60)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (d) return `${d}d ${h % 24}h`
  if (h) return `${h}h ${m % 60}m`
  return `${Math.max(1, m)}m`
}

export const fmtDur = (x) => `${Math.floor((x || 0) / 60)}:${String(Math.round(x || 0) % 60).padStart(2, '0')}`

/** Pill colours + label for a display status. */
export function statusInfo(d) {
  const last = relTime(d.last_seen_at).replace(/^(Today|Yesterday),? ?/, '')
  const amber = { bg: '#FFF1D6', fg: '#8A5A00', dot: '#E0A100' }
  return ({
    online: { bg: '#E4F6EC', fg: '#137A48', dot: '#1FA463', label: 'Online' },
    offline: { bg: '#EEF2F7', fg: '#4A5A72', dot: '#9AA8BB', label: d.last_seen_at ? `Offline · last seen ${last}` : 'Offline · never seen' },
    waking: { bg: '#EAF1FC', fg: '#1E63D6', dot: '#1E63D6', label: 'Waking' },
    'no-sound': { ...amber, label: 'Sound off' },
    stale: { ...amber, label: 'Not responding' },
    failed: { bg: '#FDECEC', fg: '#A12626', dot: '#D64545', label: "Didn't wake up" },
  })[d.status] || { bg: '#EEF2F7', fg: '#4A5A72', dot: '#9AA8BB', label: d.status }
}

export function deptNames(departments, depts) {
  if (departments === 'ALL') return ['All departments']
  return departments.map((c) => depts.find((x) => x.code === c)?.name || c)
}

export const ipOk = (ip) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test((ip || '').trim())
export const macOk = (m) => /^([0-9A-F]{2}[:-]){5}[0-9A-F]{2}$/i.test((m || '').trim())
export const urlOk = (u) => /^https?:\/\//i.test((u || '').trim())

export function validPc({ hostname, ip, mac, mesh_url: mesh, auto_wake: autoWake, auto_wake_time: wakeAt, auto_wake_days: wakeDays,
  auto_shutdown: autoOff, auto_shutdown_time: offAt, auto_shutdown_days: offDays }) {
  if (autoWake && !mac) return 'Auto wake needs the MAC address of this PC.'
  if (autoWake && !TIME_OK.test(wakeAt || '')) return 'Enter a time like 05:30 for Auto wake.'
  if (autoWake && !wakeDays?.length) return 'Choose at least one day for Auto wake.'
  if (autoOff && !mac) return 'Auto shutdown needs the MAC address of this PC.'
  if (autoOff && !TIME_OK.test(offAt || '')) return 'Enter a time like 18:00 for Auto shutdown.'
  if (autoOff && !offDays?.length) return 'Choose at least one day for Auto shutdown.'
  if (ip && !ipOk(ip)) return 'Enter a valid IP address, e.g. 192.168.30.61.'
  if (mac && !macOk(mac)) return 'MAC address must look like 3C:7C:3F:12:AB:9E.'
  if (mesh && !urlOk(mesh)) return 'MeshCentral link must start with https://'
  if (hostname != null && hostname.length > 100) return 'Hostname is too long.'
  return ''
}

export const TIME_OK = /^([01]\d|2[0-3]):[0-5]\d$/
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] // ISO 1–7

/** "05:30" → "5:30 AM" */
export function clock(hhmm) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** [1,2,3,4,5,6] → "Mon–Sat"; [1,3,5] → "Mon, Wed, Fri"; all seven → "every day" */
export function dayRanges(days) {
  const d = [...new Set(days)].sort((a, b) => a - b)
  if (d.length === 7) return 'every day'
  const runs = []
  for (const n of d) {
    const last = runs[runs.length - 1]
    if (last && n === last[1] + 1) last[1] = n
    else runs.push([n, n])
  }
  const name = (n) => WEEKDAYS[n - 1]
  return runs.map(([a, b]) => (a === b ? name(a) : b === a + 1 ? `${name(a)}, ${name(b)}` : `${name(a)}–${name(b)}`)).join(', ')
}

/** Card line: "Auto wake 5:30 AM, Mon–Sat", or '' when it's off. */
export function autoWakeLabel(d) {
  return d.auto_wake && d.auto_wake_time && d.auto_wake_days?.length ? `Auto wake ${clock(d.auto_wake_time)}, ${dayRanges(d.auto_wake_days)}` : ''
}

/** Card line: "Auto shutdown 6:00 PM, Mon–Sat", or '' when it's off. */
export function autoShutdownLabel(d) {
  return d.auto_shutdown && d.auto_shutdown_time && d.auto_shutdown_days?.length ? `Auto shutdown ${clock(d.auto_shutdown_time)}, ${dayRanges(d.auto_shutdown_days)}` : ''
}
