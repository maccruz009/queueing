/**
 * A steady 1-per-interval tick that keeps going in minimized/background tabs. Chrome throttles a
 * hidden page's own timers to about once a minute after 5 minutes; timers inside a Web Worker
 * aren't, so the worker does the counting and the page just reacts to its messages.
 * Falls back to setInterval if workers aren't available. Returns a stop() function.
 */
export function startTicker(ms, onTick) {
  let n = 0
  const tick = () => onTick(n++)
  try {
    const src = `setInterval(() => postMessage(0), ${Number(ms)})`
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    const worker = new Worker(url)
    worker.onmessage = tick
    return () => { worker.terminate(); URL.revokeObjectURL(url) }
  } catch {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  }
}
