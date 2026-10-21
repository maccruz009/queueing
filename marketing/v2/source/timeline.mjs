// Scene times follow the narration: each scene lasts its line plus a lead-in and a breath.
export const ORDER = ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro']
export const LEAD = 0.5          // picture starts, voice follows
export const TAIL = 0.7          // breath after the line before the cut
export const MIN = { intro: 7, kiosk: 9, board: 9, staff: 15, insight: 13, handsoff: 11, results: 9, outro: 8 }
export const MAX_TOTAL = 95

export function timeline(timings) {
  if (timings.map((x) => x.id).join() !== ORDER.join()) throw new Error(`narration lines must be ${ORDER.join(', ')}`)
  let at = 0
  const scenes = timings.map(({ id, duration }) => {
    const len = Math.max(MIN[id], LEAD + duration + TAIL)
    const s = { id, start: at, end: at + len, voiceAt: at + LEAD }
    at += len
    return s
  })
  if (at > MAX_TOTAL) throw new Error(`video would be ${at.toFixed(1)} s (max ${MAX_TOTAL})`)
  return { total: at, scenes }
}
