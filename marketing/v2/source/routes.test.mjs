import test from 'node:test'
import assert from 'node:assert/strict'
import { answer } from './routes.mjs'

test('kiosk ticket POST answers the hero ticket', () => {
  assert.equal(answer('POST', '/api/kiosk/tickets', {}), 'kiosk-ticket')
})
test('staff console depends on the capture state', () => {
  assert.equal(answer('GET', '/api/staff/console', { staff: 'ready' }), 'staff-ready')
  assert.equal(answer('GET', '/api/staff/console', { staff: 'serving' }), 'staff-serving')
})
test('board query string is ignored', () => {
  assert.equal(answer('GET', '/api/board?departments=LAB', { board: 'called' }), 'board-called')
})
test('kiosks list comes from the kiosk fixture', () => {
  assert.equal(answer('GET', '/api/displays?kind=kiosk', {}), 'displays-kiosk')
  assert.equal(answer('GET', '/api/displays', {}), 'displays')
})
test('blocks unknown API routes', () => {
  assert.equal(answer('GET', '/api/me', {}), null)
  assert.equal(answer('DELETE', '/api/tickets/1', {}), null)
})
test('flow plays its snapshots in order, then holds the last', () => {
  const s = { flowStep: 15 }
  assert.equal(answer('GET', '/api/flow', s), 'flow-15')
  assert.equal(answer('GET', '/api/flow', s), 'flow-16')
  assert.equal(answer('GET', '/api/flow', s), 'flow-16')
  assert.equal(answer('GET', '/api/flow', {}), 'flow')
})
