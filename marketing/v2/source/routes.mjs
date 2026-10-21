// METHOD /api/path (+ the capture's current state) → fixture name, or null = refuse.
const TABLE = [
  ['GET', '/api/kiosk/departments', () => 'kiosk-departments'],
  ['POST', '/api/kiosk/tickets', () => 'kiosk-ticket'],
  ['POST', '/api/device/heartbeat', (s) => (s.device === 'kiosk' ? 'heartbeat-kiosk' : 'heartbeat-board')],
  ['GET', '/api/board', (s) => `board-${s.board || 'idle'}`],
  ['GET', '/api/staff/console', (s) => `staff-${s.staff || 'ready'}`],
  ['POST', '/api/staff/call', () => 'staff-serving'],
  ['POST', '/api/staff/transfer', () => 'staff-transferred'],
  ['GET', '/api/dashboard', () => 'dashboard'],
  ['GET', '/api/reports/summary', () => 'reports-summary'],
  ['GET', '/api/departments', () => 'departments'],
  ['GET', '/api/displays', (s, q) => (q.get('kind') === 'kiosk' ? 'displays-kiosk' : 'displays')],
  ['GET', '/api/playlists', () => 'playlists'],
  ['GET', '/api/flow', (s) => (s.flowStep === undefined ? 'flow' : `flow-${String(Math.min(s.flowStep++, 16)).padStart(2, '0')}`)],
]

export function answer(method, url, state) {
  const u = new URL(url, 'http://x')
  const row = TABLE.find(([m, p]) => m === method && p === u.pathname)
  return row ? row[2](state, u.searchParams) : null
}
