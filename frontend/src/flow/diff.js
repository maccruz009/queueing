/**
 * Patient-flow change detection: what happened between two /api/flow polls, per ticket number.
 * A number keeps its identity across transfers (same number, new department), so it is the key.
 * Pure function, no DOM: tested with `node --test src/flow/diff.test.js`.
 */

/** A ticket issued this recently (server time) walks in through the kiosk; older ones just walk in. */
export const FRESH_SEC = 90

/** tickets[] → Map(number → ticket) */
export const byNumber = (tickets) => new Map(tickets.map((t) => [t.number, t]))

/**
 * Events in the order to animate them. Each is { type, number, t } (t = the new ticket state;
 * for 'leave' it's the last known one) plus 'from' (department code) for transfers.
 * type: arrive (kiosk: bool) | transfer | call | recall | skip | requeue | leave
 */
export function diff(prev, next, serverTime) {
  const events = []
  const now = Date.parse(serverTime)

  for (const [number, t] of next) {
    const p = prev.get(number)
    if (!p) {
      const age = (now - Date.parse(t.issued_at)) / 1000
      events.push({ type: 'arrive', number, t, kiosk: Number.isFinite(age) && age <= FRESH_SEC })
      if (t.status === 'serving') events.push({ type: 'call', number, t })
      else if (t.status === 'skipped') events.push({ type: 'skip', number, t })
      continue
    }
    if (p.department !== t.department) {
      events.push({ type: 'transfer', number, t, from: p.department })
      if (t.status === 'serving') events.push({ type: 'call', number, t })
      else if (t.status === 'skipped') events.push({ type: 'skip', number, t })
      continue
    }
    if (t.status === 'serving') {
      if (p.status !== 'serving' || p.point_id !== t.point_id) events.push({ type: 'call', number, t })
      else if (t.call_id !== p.call_id) events.push({ type: 'recall', number, t })
    } else if (t.status === 'skipped' && p.status !== 'skipped') {
      events.push({ type: 'skip', number, t })
    } else if (t.status === 'waiting' && p.status !== 'waiting') {
      events.push({ type: 'requeue', number, t })
    }
  }

  for (const [number, p] of prev) {
    if (!next.has(number)) events.push({ type: 'leave', number, t: p })
  }
  return events
}
