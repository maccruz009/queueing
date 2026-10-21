import test from 'node:test'
import assert from 'node:assert/strict'
import { timeline, LEAD, TAIL, MIN } from './timeline.mjs'

const t = (id, duration) => ({ id, duration, words: [] })
const ids = ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro']

test('scenes follow each other and voice starts after the lead-in', () => {
  const tl = timeline(ids.map((id) => t(id, 8)))
  assert.equal(tl.scenes[0].start, 0)
  assert.equal(tl.scenes[0].voiceAt, LEAD)
  for (let i = 1; i < 8; i++) assert.equal(tl.scenes[i].start, tl.scenes[i - 1].end)
  assert.equal(tl.total, tl.scenes[7].end)
})
test('a long line stretches its scene, never cut', () => {
  const tl = timeline(ids.map((id) => t(id, id === 'staff' ? 15.5 : 8)))
  const s = tl.scenes.find((x) => x.id === 'staff')
  assert.ok(s.end - s.voiceAt >= 15.5 + TAIL - 1e-9)
})
test('short lines still get the minimum scene length', () => {
  const tl = timeline(ids.map((id) => t(id, 2)))
  for (const s of tl.scenes) assert.ok(s.end - s.start >= (MIN[s.id] ?? 0) - 1e-9)
})
test('refuses a video over 95 s', () => {
  assert.throws(() => timeline(ids.map((id) => t(id, 12))), /max 95/)
})
test('refuses missing or reordered lines', () => {
  assert.throws(() => timeline(ids.slice(1).map((id) => t(id, 8))), /lines/)
})
