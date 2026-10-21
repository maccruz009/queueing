// node capture.mjs [scene ...]  →  marketing/v2/shots/**  +  shots/targets.json
// Real MEDQ pages in a throwaway, muted Chrome. Every API call is answered from ../fixtures
// (demo data); unknown API routes and outside hosts are refused, and the run then fails.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch } from './cdp.mjs'
import { answer } from './routes.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = join(HERE, '..', 'fixtures')
const SHOTS = join(HERE, '..', 'shots')
const APP = 'http://127.0.0.1:5193'
const ONLY = process.argv.slice(2)
const want = (s) => !ONLY.length || ONLY.includes(s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = {} // current capture state, read by routes.mjs
const TARGETS_FILE = join(SHOTS, 'targets.json')
const targets = existsSync(TARGETS_FILE) ? JSON.parse(readFileSync(TARGETS_FILE, 'utf8')) : {}
const problems = []

const page = await launch({ port: 9451, profile: join(tmpdir(), 'medq-cap'), headless: false, args: ['--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] })
try {
  await page.send('Page.enable')
  // Kiosk printing: no print dialog in the capture browser; pretend the print finished.
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.print = () => setTimeout(() => window.dispatchEvent(new Event('afterprint')), 300);` })
  // The demo morning: clocks read a minute after the hero's ticket was issued (fixture time), not the real time.
  const demoNow = Date.parse(JSON.parse(readFileSync(join(FIX, 'kiosk-ticket.json'))).issued_at) + 60_000
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const off = ${demoNow} - Date.now(), R = Date
    class D extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off) } static now() { return R.now() + off } }
    window.Date = D
  })();` })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  page.on(async (m) => {
    if (m.method !== 'Fetch.requestPaused') return
    const { requestId, request } = m.params
    const url = new URL(request.url)
    try {
      if (url.port === '8023') {
        const cors = [
          { name: 'Access-Control-Allow-Origin', value: APP },
          { name: 'Access-Control-Allow-Credentials', value: 'true' },
          { name: 'Access-Control-Allow-Headers', value: '*' },
          { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' },
          { name: 'Content-Type', value: 'application/json' },
        ]
        if (request.method === 'OPTIONS') return await page.send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors })
        const name = answer(request.method, url.pathname + url.search, state)
        if (!name) {
          problems.push(`${request.method} ${url.pathname}`)
          return await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
        }
        const body = readFileSync(join(FIX, `${name}.json`))
        return await page.send('Fetch.fulfillRequest', { requestId, responseCode: name === 'kiosk-ticket' ? 201 : 200, responseHeaders: cors, body: body.toString('base64') })
      }
      const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
      if (local || url.protocol === 'data:' || url.protocol === 'blob:') return await page.send('Fetch.continueRequest', { requestId })
      problems.push(`external ${url.hostname}`)
      return await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    } catch { /* request already gone (page navigated) */ }
  })

  const go = async (path, storage = {}) => {
    await page.send('Page.navigate', { url: `${APP}/login` }); await sleep(1500)
    await page.evaluate(`localStorage.clear(); sessionStorage.clear(); ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')} 1`)
    await page.send('Page.navigate', { url: APP + path }); await sleep(4500)
  }
  const fontsReady = async () => {
    const ok = await page.evaluate(`document.fonts.ready.then(() => document.fonts.check('24px "Material Symbols Rounded"'))`)
    if (!ok) throw new Error('icon font not loaded: screenshots would show icon names as text')
  }
  // The visible element whose text contains `text`: buttons first, smallest match wins.
  const box = (text) => page.evaluate(`(() => {
    const t = ${JSON.stringify(text)}
    const vis = (e) => e.offsetParent && e.getBoundingClientRect().width > 0
    const pick = (sel) => [...document.querySelectorAll(sel)].filter((e) => vis(e) && e.innerText.includes(t)).sort((a, b) => a.innerText.length - b.innerText.length)[0]
    const el = pick('button, a, [role=button]') || pick('div, li, span')
    if (!el) return null
    const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
  })()`)
  const shot = async (name, nextTarget) => {
    await fontsReady()
    if (nextTarget) {
      const b = await box(nextTarget)
      if (!b) throw new Error(`${name}: no element with text "${nextTarget}"`)
      targets[name] = { [nextTarget]: b }
    }
    const file = join(SHOTS, `${name}.png`); mkdirSync(dirname(file), { recursive: true })
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(file, Buffer.from(data, 'base64')); console.log('shot', name)
  }
  const clickText = async (text, wait = 1500) => {
    const b = await box(text)
    if (!b) throw new Error(`no element with text "${text}" to click`)
    const [x, y] = [b[0] + b[2] / 2, b[1] + b[3] / 2]
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await sleep(wait)
  }
  const STAFF_USER = JSON.stringify({ id: 6, name: 'Grace Tan', username: 'gtan', role: 'staff' })
  const ADMIN_USER = JSON.stringify({ id: 1, name: 'Maria Santos', username: 'msantos', role: 'admin' })

  if (want('kiosk')) {
    Object.assign(state, { device: 'kiosk' })
    await go('/kiosk', { 'mmg-kiosk-token': 'demo' })
    await shot('kiosk/01-welcome', 'Get a queue number'); await clickText('Get a queue number')
    await shot('kiosk/02-type', 'Senior Citizen');         await clickText('Senior Citizen')
    await shot('kiosk/03-department', 'Laboratory');       await clickText('Laboratory', 5500)
    await shot('kiosk/04-ticket')
  }

  if (want('board')) {
    Object.assign(state, { device: 'board', board: 'idle' })
    await go('/board', { 'mmg-display-token': 'demo' })
    await shot('board/01-idle')
    state.board = 'called'; await sleep(3000) // next 2 s poll picks up the call
    await shot('board/02-called')
    await sleep(500); await shot('board/03-called-b') // the other blink phase
  }

  if (want('staff')) {
    Object.assign(state, { device: null, staff: 'ready' })
    await go('/staff', { 'mmg-token': 'demo', 'mmg-user': STAFF_USER })
    await shot('staff/01-ready', 'Call next');   state.staff = 'serving'; await clickText('Call next')
    await shot('staff/02-serving', 'Transfer');  await clickText('Transfer')
    await shot('staff/03-transfer', 'Cashier');  await clickText('Cashier', 800)
    targets['staff/03-transfer-picked'] = { Transfer: await box('Transfer') }
    await shot('staff/03-transfer-picked');      state.staff = 'transferred'
    await page.evaluate(`[...document.querySelectorAll('.modal button, [role=dialog] button')].filter(b => b.innerText.trim() === 'Transfer').pop()?.click(); 1`)
    await sleep(1500); await shot('staff/04-transferred', 'Done (')
    state.staff = 'done-tab'; await sleep(4500); await clickText('Done (')
    await shot('staff/05-done-tab')
    // Pop-out: open it (needs a user gesture), copy its DOM into a 340×445 page, screenshot that.
    state.staff = 'serving'; await sleep(4500)
    await page.evaluate(`document.querySelector('.s-popout').click(); 1`, true); await sleep(2000)
    const popHtml = await page.evaluate(`documentPictureInPicture.window.document.documentElement.outerHTML`)
    await page.evaluate(`documentPictureInPicture.window.close(); 1`)
    await page.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 445, deviceScaleFactor: 2, mobile: false })
    await page.send('Page.navigate', { url: `${APP}/login` }); await sleep(1000)
    await page.evaluate(`document.open(); document.write(${JSON.stringify(popHtml)}); document.close(); 1`); await sleep(1500)
    await shot('staff/06-popout')
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false })
  }

  for (const [path, name, target] of [['/dashboard', 'dashboard/01'], ['/reports', 'reports/01', 'Export'], ['/displays', 'displays/01'], ['/kiosks', 'kiosks/01']]) {
    if (!want(name.split('/')[0])) continue
    await go(path, { 'mmg-token': 'demo', 'mmg-user': ADMIN_USER })
    await shot(name, target)
  }

  if (want('flow')) {
    // Patient Flow: the snapshots flow-00…15 are served one per 3 s poll, so people walk, get called
    // and served. Chrome's screencast records 30 s; the busiest 6 s (the most repaints) become
    // 180 frames at 30 fps (JPEG, to keep the video page small).
    state.flowStep = 0
    await go('/flow'); await fontsReady()
    const got = []
    page.on((m) => {
      if (m.method !== 'Page.screencastFrame') return
      got.push({ t: m.params.metadata.timestamp, data: m.params.data })
      page.send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {})
    })
    await page.send('Page.startScreencast', { format: 'jpeg', quality: 88, everyNthFrame: 1, maxWidth: 1920, maxHeight: 1080 })
    await sleep(30000)
    await page.send('Page.stopScreencast')
    let best = 0, bestN = -1
    for (let i = 0; i < got.length; i++) {
      const n = got.filter((f) => f.t >= got[i].t && f.t < got[i].t + 6).length
      if (got[i].t + 6 <= got[got.length - 1].t && n > bestN) { best = got[i].t; bestN = n }
    }
    if (bestN < 60) throw new Error(`flow: too little motion (${bestN} repaints in the best 6 s)`)
    mkdirSync(join(SHOTS, 'flow'), { recursive: true })
    for (let i = 0, j = 0; i < 180; i++) {
      while (j + 1 < got.length && got[j + 1].t <= best + i / 30) j++
      writeFileSync(join(SHOTS, 'flow', `f${String(i).padStart(3, '0')}.jpg`), Buffer.from(got[j].data, 'base64'))
    }
    console.log(`shot flow/f000-f179 (${bestN} repaints in the chosen 6 s of ${got.length})`)
    delete state.flowStep
  }

  writeFileSync(TARGETS_FILE, JSON.stringify(targets, null, 1))
} finally {
  await page.close()
}
if (problems.length) { console.error('UNANSWERED / BLOCKED:', [...new Set(problems)]); process.exit(1) }
console.log('unanswered === 0, external === 0')
