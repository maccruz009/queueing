import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Launches a throwaway Chrome (own profile, deleted on close) and returns a page client. */
export async function launch({ port, profile, headless = true, width = 1920, height = 1080, args = [] }) {
  const proc = spawn(CHROME, [
    ...(headless ? ['--headless=new'] : ['--window-position=-2400,0']),
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--no-first-run', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', ...args, 'about:blank',
  ], { stdio: 'ignore' })
  let tabs
  for (let i = 0; i < 50 && !tabs; i++) {
    try { tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() } catch { await sleep(200) }
  }
  if (!tabs) { proc.kill(); throw new Error('Chrome did not start') }
  const page = await connect(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
  page.close = async () => { try { page.ws.close() } catch { /* gone */ } proc.kill(); await sleep(1000); rmSync(profile, { recursive: true, force: true }) }
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return page
}

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const waiters = new Map()
  const handlers = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id) } else handlers.forEach((h) => h(m))
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const my = ++id
    waiters.set(my, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    ws.send(JSON.stringify({ id: my, method, params }))
  })
  const evaluate = async (expression, userGesture = false) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  return { send, evaluate, on: (h) => handlers.push(h), ws }
}
