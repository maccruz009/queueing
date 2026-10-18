/**
 * Staff console: a short soft chime when new patients join the queue while staff are away.
 * Rising C5 → E5 (the TV board's call chime falls E5 → C5), quieter, so the two don't get
 * mixed up at a counter that can hear the board.
 *
 * Chrome only lets a page make sound after a click or key press on it. The first one anywhere
 * in the console (or its pop-out) unlocks the chime for the rest of the session; staff always
 * click Open at the start of a shift. The staff launcher also passes
 * --autoplay-policy=no-user-gesture-required, which unlocks it from the start.
 */
let ctx = null

function context() {
  if (!ctx || ctx.state === 'closed') {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  return ctx
}

/** Call once from the console; `doc` lets the pop-out's clicks unlock the sound too. */
export function unlockChimeOn(doc = document) {
  const unlock = () => { try { const c = context(); if (c && c.state !== 'running') c.resume() } catch { /* no sound */ } }
  doc.addEventListener('pointerdown', unlock, true)
  doc.addEventListener('keydown', unlock, true)
  unlock() // works straight away with the launcher's autoplay flag
  return () => {
    doc.removeEventListener('pointerdown', unlock, true)
    doc.removeEventListener('keydown', unlock, true)
  }
}

export function playChime() {
  try {
    const c = context()
    if (!c) return
    if (c.state !== 'running') c.resume()
    for (const [freq, t0] of [[523.25, 0], [659.25, 0.18]]) {
      [1, 2].forEach((h, i) => {
        const o = c.createOscillator()
        const g = c.createGain()
        const st = c.currentTime + 0.05 + t0
        o.type = 'sine'
        o.frequency.value = freq * h
        g.gain.setValueAtTime(0.0001, st)
        g.gain.exponentialRampToValueAtTime(i ? 0.05 : 0.22, st + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, st + 0.9)
        o.connect(g).connect(c.destination)
        o.start(st)
        o.stop(st + 1)
      })
    }
  } catch { /* sound is a nice-to-have; never break the console */ }
}
