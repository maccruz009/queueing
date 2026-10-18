// Run: node --test src/flow/diff.test.js   (Node's built-in test runner, no packages needed)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byNumber, diff } from './diff.js'

const NOW = '2026-10-15T03:00:00Z'
const ago = (sec) => new Date(Date.parse(NOW) - sec * 1000).toISOString()
const tk = (number, over = {}) => ({ number, priority: number.startsWith('P'), department: 'INF', status: 'waiting', issued_at: ago(10), called_at: null, point_id: null, call_id: null, ...over })
const run = (prev, next) => diff(byNumber(prev), byNumber(next), NOW).map((e) => `${e.type}:${e.number}${e.type === 'arrive' ? (e.kiosk ? ':kiosk' : ':door') : ''}`)

test('nothing changed → no events', () => {
  assert.deepEqual(run([tk('R-001')], [tk('R-001')]), [])
})

test('a new ticket arrives through the kiosk; an old one (e.g. moved back by an admin) walks straight in', () => {
  assert.deepEqual(run([], [tk('R-001'), tk('R-002', { issued_at: ago(600) })]), ['arrive:R-001:kiosk', 'arrive:R-002:door'])
})

test('waiting → serving is a call; a new call id while serving is a recall', () => {
  const serving = tk('R-001', { status: 'serving', point_id: 1, call_id: 10 })
  assert.deepEqual(run([tk('R-001')], [serving]), ['call:R-001'])
  assert.deepEqual(run([serving], [{ ...serving, call_id: 11 }]), ['recall:R-001'])
  assert.deepEqual(run([serving], [serving]), [])
})

test('a different department is a transfer, followed by a call if it was already called there', () => {
  assert.deepEqual(run([tk('R-001', { status: 'serving', point_id: 1 })], [tk('R-001', { department: 'CSH' })]), ['transfer:R-001'])
  assert.deepEqual(run([tk('R-001')], [tk('R-001', { department: 'CSH', status: 'serving', point_id: 3 })]), ['transfer:R-001', 'call:R-001'])
})

test('skipped, called back from skipped, and gone', () => {
  const serving = tk('R-001', { status: 'serving', point_id: 1, call_id: 1 })
  const skipped = { ...serving, status: 'skipped' }
  assert.deepEqual(run([serving], [skipped]), ['skip:R-001'])
  assert.deepEqual(run([skipped], [{ ...serving, call_id: 2 }]), ['call:R-001'])
  assert.deepEqual(run([serving], []), ['leave:R-001'])
})

test('a ticket that arrives and is called between two polls gets both steps', () => {
  assert.deepEqual(run([], [tk('P-002', { status: 'serving', point_id: 1, call_id: 5 })]), ['arrive:P-002:kiosk', 'call:P-002'])
})
