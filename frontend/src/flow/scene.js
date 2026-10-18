/**
 * Live patient-flow scene (from patient-flow.html). Plain DOM/SVG, no React: the page mounts
 * createFlow(root, opts) once and the engine owns everything inside root.
 *
 * Polls opts.load() every POLL_MS, diffs with the previous poll (diff.js) and plays
 * each change as an animation, one queue of actions per patient. First load, a changed
 * department setup, or a long gap (tab hidden, network down) places everyone directly instead.
 */
import { byNumber, diff } from './diff'

const POLL_MS = 3000
const RESYNC_GAP_MS = 30000 // longer than this without a good poll: place everyone directly
const FRAME_MS = 1000 / 30 // 30 fps cap: this runs on TV PCs
const LOG_MAX = 9
const BACKLOG_MAX = 4 // a patient with more queued steps than this is snapped into place

const NS = 'http://www.w3.org/2000/svg'
const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e }
const txt = (parent, x, y, s, cls, extra) => { const e = mk('text', Object.assign({ x, y, 'text-anchor': 'middle', class: cls }, extra || {}), parent); e.textContent = s; return e }
const rand = (a, b) => a + Math.random() * (b - a)
const pick = (a) => a[Math.floor(Math.random() * a.length)]
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

/* Scene geometry: one lane, left to right in the department setup order */
const FLOOR = 372, FRONT = 428, DOOR_X = 58, KIOSK_SPOT = 128, GUARD_X = 222, H = 470
const LOBBY_W = 260, COUNTER_W = 120
const WALK = 92
const SHIRTS = ['#D9734E', '#4F7CC9', '#C9A13B', '#8E6BBF', '#4FA37A', '#C85C7A', '#5B9AA8', '#B5704A']
const SKINS = ['#E8B98F', '#C99167', '#A8724D', '#8A5A3B', '#F0C9A4']
const HAIR = ['#2B1D16', '#3B2A20', '#1A1A1A', '#5A3A22', '#6B6B6B']

/** Desk props by department icon (Admin → Departments). Anything else gets a PC. */
function itemFor(icon) {
  if (icon === 'radiology') return 'xray'
  if (['biotech', 'science', 'labs', 'bloodtype'].includes(icon)) return 'lab'
  if (['payments', 'point_of_sale', 'receipt_long', 'account_balance_wallet', 'paid'].includes(icon)) return 'till'
  return 'pc'
}

/* Person vector: origin at the feet, faces right before flipping (unchanged from the mockup) */
function makePerson(parent, opts) {
  const g = mk('g', {}, parent)
  const flip = mk('g', {}, g)
  const body = mk('g', {}, flip)
  const leg = (col) => { const L = mk('g', {}, body); mk('line', { x1: 0, y1: -34, x2: 0, y2: -17, stroke: col, 'stroke-width': 6.5, 'stroke-linecap': 'round' }, L)
    const S = mk('g', {}, L); mk('line', { x1: 0, y1: -17, x2: 0, y2: -1, stroke: col, 'stroke-width': 6, 'stroke-linecap': 'round' }, S)
    mk('path', { d: 'M-2.5,-2 h9 a2,2 0 0 1 0,3 h-9 z', fill: 'var(--ink)' }, S); return { L, S } }
  const arm = (col) => { const A = mk('g', {}, body); mk('line', { x1: 0, y1: -55, x2: 0, y2: -37, stroke: col, 'stroke-width': 5, 'stroke-linecap': 'round' }, A)
    mk('circle', { cx: 0, cy: -36, r: 2.8, fill: opts.skin }, A); return A }
  const pantsCol = opts.pants || 'var(--pants)'
  const legB = leg(pantsCol); legB.L.setAttribute('opacity', '0.75')
  const armB = arm(opts.shirtDark || opts.shirt)
  mk('rect', { x: -8, y: -61, width: 16, height: 30, rx: 6, fill: opts.shirt }, body)
  if (opts.patch) mk('circle', { cx: 3, cy: -52, r: 2.6, fill: '#D4A72C' }, body)
  const legA = leg(pantsCol)
  mk('rect', { x: -2.5, y: -66, width: 5, height: 6, fill: opts.skin }, body)
  mk('circle', { cx: 0.5, cy: -72, r: 8, fill: opts.skin }, body)
  mk('path', { d: 'M-8,-72 A8.2,8.2 0 0 1 8.2,-74 L5,-74 A5,4 0 0 0 -3,-71 L-4,-64 L-8.5,-66 Z', fill: opts.hair }, body)
  mk('circle', { cx: 4.5, cy: -72.5, r: 1.1, fill: '#1A1A1A' }, body)
  if (opts.cap) mk('path', { d: 'M-8.5,-75 A8.5,6 0 0 1 8.5,-75 L8.5,-77 A8.5,8 0 0 0 -8.5,-77 Z', fill: opts.cap }, body)
  const armA = arm(opts.shirt)
  if (opts.cane) mk('line', { x1: 1, y1: -36, x2: 5, y2: -1, stroke: 'var(--frame)', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, armA)
  const slip = mk('g', { opacity: 0 }, armA)
  mk('rect', { x: -1, y: -41, width: 9, height: 11, rx: 1, fill: 'var(--slip)', stroke: 'var(--slip-line)', 'stroke-width': 0.8 }, slip)
  mk('line', { x1: 1, y1: -37.5, x2: 6, y2: -37.5, stroke: 'var(--slip-line)', 'stroke-width': 0.8 }, slip)
  mk('line', { x1: 1, y1: -35, x2: 6, y2: -35, stroke: 'var(--slip-line)', 'stroke-width': 0.8 }, slip)
  return { g, flip, body, legA, legB, armA, armB, slip }
}
function pose(P, kind, ph, dir) {
  let thA = 0, thB = 0, kA = 0, kB = 0, aA = 4, aB = -4, off = 0
  if (kind === 'walk') { thA = 26 * Math.sin(ph); thB = -thA; kA = 6 + 22 * Math.max(0, Math.sin(ph - 1.4)); kB = 6 + 22 * Math.max(0, Math.sin(ph - 1.4 + Math.PI)); aA = -thA * 0.8; aB = -thB * 0.8; off = -Math.abs(Math.cos(ph)) * 2 }
  else if (kind === 'sit') { thA = thB = 88; kA = kB = 88; aA = aB = 38; off = 13 }
  else if (kind === 'work') { aA = 62 + 10 * Math.sin(ph * 1.4); aB = 30 }
  else if (kind === 'hand') { aA = 70; aB = 6 }
  // Skip the DOM writes when nothing moved (standing/sitting people): cheap on TV PCs.
  const key = kind === 'walk' || kind === 'work' ? null : `${kind}|${dir}`
  if (key && P.lastPose === key) return
  P.lastPose = key
  P.flip.setAttribute('transform', 'scale(' + dir + ',1)')
  P.body.setAttribute('transform', 'translate(0,' + off.toFixed(1) + ')')
  P.legA.L.setAttribute('transform', 'rotate(' + (-thA).toFixed(1) + ',0,-34)'); P.legA.S.setAttribute('transform', 'rotate(' + kA.toFixed(1) + ',0,-17)')
  P.legB.L.setAttribute('transform', 'rotate(' + (-thB).toFixed(1) + ',0,-34)'); P.legB.S.setAttribute('transform', 'rotate(' + kB.toFixed(1) + ',0,-17)')
  P.armA.setAttribute('transform', 'rotate(' + (-aA).toFixed(1) + ',0,-55)'); P.armB.setAttribute('transform', 'rotate(' + (-aB).toFixed(1) + ',0,-55)')
}

const TEMPLATE = `
<div class="wrap">
  <header>
    <div class="f-brand">
      <img src="/logo.png" alt="Medical Mission Group Hospital logo" />
      <div><b>Medical Mission Group Hospital</b><span>Patient Flow</span></div>
    </div>
    <div class="head-right">
      <span class="notice" data-ref="notice"></span>
      <button type="button" class="f-pick-btn" data-ref="actBtn" aria-expanded="false"><span class="ms">history</span><span>Activity</span><span class="f-count" data-ref="actCount" hidden></span></button>
      <div class="f-pick">
        <button type="button" class="f-pick-btn" data-ref="pickBtn" aria-haspopup="true" aria-expanded="false"><span class="ms">tune</span><span data-ref="pickLbl">Departments</span></button>
        <div class="f-pick-panel" data-ref="pickPanel" hidden>
          <div class="f-pick-head"><b>Show departments</b><span><button type="button" class="f-pick-all" data-ref="pickReset" title="Back to the Admin → Departments order">Reset order</button><button type="button" class="f-pick-all" data-ref="pickAll">All</button></span></div>
          <p class="f-pick-hint">Tick to show. Drag or use the arrows to change the left-to-right order.</p>
          <div class="f-pick-list" data-ref="pickList"></div>
        </div>
      </div>
      <span class="live" data-ref="live"><i></i><span>Live</span></span>
      <div class="clock"><b data-ref="clock">--:--</b><span data-ref="clockLbl"></span></div>
    </div>
  </header>
  <div class="scene-wrap">
    <span class="f-tab f-tab1"></span><span class="f-tab f-tab2"></span>
    <div class="scene">
      <svg data-ref="plan" role="img" aria-label="Side view of the hospital lane: entrance, kiosk and every department, with patients walking, waiting and being served">
        <g data-ref="bg"></g><g data-ref="staff"></g><g data-ref="fg"></g><g data-ref="seatsBack"></g><g data-ref="rowPeople"></g>
        <g data-ref="seatsFront"></g><g data-ref="backPeople"></g><g data-ref="frontPeople"></g><g data-ref="overlay"></g>
      </svg>
      <div class="legend">
        <span><i style="background:var(--s-arrive)"></i>Arriving or leaving</span>
        <span><i style="background:var(--s-wait)"></i>Waiting</span>
        <span><i style="background:var(--s-called)"></i>Number called</span>
        <span><i style="background:var(--s-serve)"></i>Being served</span>
        <span><i style="background:#fff;border:2.5px solid var(--pri)"></i>P priority, called first · R regular</span>
        <span><i style="background:var(--s-arrive);opacity:.55"></i>Missed (skipped)</span>
      </div>
    </div>
  </div>
  <div class="panels">
    <section class="f-card"><div class="f-card-head"><span class="ms">view_list</span><b>Queue boards</b></div><div class="boards" data-ref="boards"></div></section>
  </div>
  <aside class="f-drawer" data-ref="drawer" aria-label="Activity" aria-hidden="true">
    <div class="f-card-head"><span class="ms">history</span><b>Activity</b>
      <button type="button" class="f-drawer-close" data-ref="actClose" title="Close (Esc)"><span class="ms">close</span></button></div>
    <ol class="log" data-ref="log"></ol>
    <div class="stats" data-ref="stats"></div>
  </aside>
</div>`

/**
 * @param {HTMLElement} root
 * @param {{ load: () => Promise<object>, selected?: string[] | null, order?: string[] | null,
 *   onChange?: (v: { shown: string[] | null, order: string[] | null }) => void,
 *   activityOpen?: boolean, onActivity?: (open: boolean) => void }} opts
 *   load() resolves to the /api/flow payload (all departments). selected: department codes to show
 *   (null = all); order: left-to-right order of all codes (null = setup order). onChange is told
 *   when the header picker changes either: shown = the codes on screen in order (null = all, setup order).
 */
export function createFlow(root, opts) {
  root.innerHTML = TEMPLATE
  const R = {}
  root.querySelectorAll('[data-ref]').forEach((e) => { R[e.dataset.ref] = e })

  let T = 0, events = [], people = [], ST = [], byCode = {}, W = 1600
  let KIOSK = {}, GUARD = {}, doorL, doorR, doorOpen = 0, kioskBusy = 0
  let layoutKey = '', snapshot = null, lastGoodPoll = 0, stats = null, alive = true, pollTimer = 0, raf = 0
  let lastTs = null, lastFrame = 0
  let selected = opts.selected?.length ? new Set(opts.selected.map((c) => c.toUpperCase())) : null // null = all
  let order = opts.order?.length ? opts.order.map((c) => c.toUpperCase()) : null // null = Admin → Departments order
  let lastRaw = null, pickKey = ''

  const at = (dt, fn) => events.push({ t: T + dt, fn })

  /* ---------- Static scene, built from the departments ---------- */
  function buildScene(departments) {
    for (const k of ['bg', 'staff', 'fg', 'seatsBack', 'seatsFront', 'overlay', 'rowPeople', 'backPeople', 'frontPeople']) R[k].innerHTML = ''
    ST = []; byCode = {}
    let x = LOBBY_W + 10
    departments.forEach((d) => {
      const pts = d.points.length ? d.points : [{ id: null, number: 1, is_open: false }]
      const k = pts.length
      const seatsX0 = x + 46 + (k - 1) * COUNTER_W + 134
      const st = { code: d.code, name: d.name, icon: d.icon, unit: d.unit_label, item: itemFor(d.icon), x0: x, w: seatsX0 - x + 150, seatsX0, queue: [], missed: [], seats: [] }
      st.counters = pts.map((p, j) => ({ pointId: p.id, number: p.number, open: !!p.is_open, staffX: x + 46 + j * COUNTER_W, current: null, svcStart: 0, svcEnd: 0, staffWave: 0 }))
      st.counters.forEach((c) => { c.spot = c.staffX + 86 })
      for (let i = 0; i < 5; i++) { st.seats.push({ x: seatsX0 + i * 28, y: FLOOR, row: 0, tier: i % 2 }); st.seats.push({ x: seatsX0 + 14 + i * 28, y: FLOOR - 14, row: 1, tier: 2 + i % 2 }) }
      st.occ = st.seats.map(() => null)
      ST.push(st); byCode[d.code] = st
      x += st.w
    })
    W = x + 20
    R.plan.setAttribute('viewBox', `0 0 ${W} ${H}`)
    drawStatic()
  }

  function drawStatic() {
    const bg = R.bg, fg = R.fg
    mk('rect', { x: 0, y: 0, width: W, height: H, fill: 'var(--lobby)' }, bg)
    ST.forEach((s, i) => mk('rect', { x: s.x0, y: 20, width: s.w, height: FLOOR - 20, fill: i % 2 ? 'var(--wall-alt)' : 'var(--wall)' }, bg))
    mk('rect', { x: 0, y: 12, width: W, height: 10, fill: 'var(--pillar)' }, bg)
    ;[LOBBY_W - 5, ...ST.map((s) => s.x0 + s.w - 5)].forEach((px) => mk('rect', { x: px, y: 20, width: 10, height: FLOOR - 20, fill: 'var(--pillar)' }, bg))
    mk('rect', { x: 0, y: FLOOR, width: W, height: H - FLOOR, fill: 'var(--floor)' }, bg)
    mk('rect', { x: 0, y: FLOOR - 6, width: W, height: 6, fill: 'var(--base)' }, bg)
    for (let lx = 0; lx <= W; lx += 48) mk('line', { x1: lx, y1: FLOOR, x2: lx - 30, y2: H, stroke: 'var(--floor-line)', 'stroke-width': 1 }, bg)
    ;[FLOOR + 28, FLOOR + 62].forEach((y) => mk('line', { x1: 0, y1: y, x2: W, y2: y, stroke: 'var(--floor-line)', 'stroke-width': 1 }, bg))
    const sign = (sx, w, label) => { mk('line', { x1: sx + 20, y1: 22, x2: sx + 20, y2: 34, stroke: 'var(--frame)', 'stroke-width': 2 }, bg); mk('line', { x1: sx + w - 20, y1: 22, x2: sx + w - 20, y2: 34, stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
      mk('rect', { x: sx, y: 34, width: w, height: 30, rx: 3, fill: 'var(--sign)' }, bg); txt(bg, sx + w / 2, 55, label, 'sign-t') }
    sign(4, 110, 'Entrance'); sign(120, 128, 'Kiosk')
    mk('rect', { x: 16, y: 150, width: 86, height: FLOOR - 150, fill: 'var(--frame)' }, bg)
    mk('rect', { x: 22, y: 156, width: 74, height: FLOOR - 156, fill: 'var(--paper)' }, bg)
    doorL = mk('rect', { x: 22, y: 156, width: 37, height: FLOOR - 156, fill: 'var(--glass)', stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
    doorR = mk('rect', { x: 59, y: 156, width: 37, height: FLOOR - 156, fill: 'var(--glass)', stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
    const k = mk('g', {}, bg)
    mk('rect', { x: 150, y: FLOOR - 104, width: 36, height: 104, rx: 4, fill: 'var(--desk-top)' }, k)
    mk('rect', { x: 154, y: FLOOR - 98, width: 28, height: 34, rx: 2, fill: 'var(--screen)' }, k)
    KIOSK = {}
    KIOSK.screen = mk('rect', { x: 157, y: FLOOR - 95, width: 22, height: 28, rx: 1, fill: 'var(--accent)', opacity: 0.35 }, k)
    mk('rect', { x: 158, y: FLOOR - 56, width: 20, height: 3, rx: 1, fill: 'var(--screen)' }, k)
    KIOSK.ticket = mk('rect', { x: 161, y: FLOOR - 55, width: 14, height: 0, fill: 'var(--slip)', stroke: 'var(--slip-line)', 'stroke-width': 0.6 }, k)

    for (const s of ST) {
      const x0 = s.x0
      const cx = s.seatsX0 + 72
      mk('line', { x1: cx, y1: 22, x2: cx, y2: 94, stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
      sign(x0 + s.w - 240, 200, s.name) // after the screen's pole, so the pole hangs behind the sign
      mk('rect', { x: cx - 74, y: 94, width: 148, height: 62, rx: 4, fill: 'var(--screen)', stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
      s.flash = mk('rect', { x: cx - 72, y: 96, width: 144, height: 58, rx: 3, class: 'scr-flash' }, bg)
      txt(bg, cx, 112, 'NOW SERVING', 'scr-l')
      s.screenNum = txt(bg, cx, 142, '—', 'scr-n')
      if (s.item === 'xray') { mk('rect', { x: x0 + 14, y: 150, width: 62, height: 70, rx: 3, fill: 'var(--screen)', stroke: 'var(--frame)', 'stroke-width': 2 }, bg)
        for (let i = 0; i < 5; i++) mk('path', { d: 'M' + (x0 + 24) + ',' + (166 + i * 10) + ' q21,-6 42,0', fill: 'none', stroke: 'var(--screen-ink)', 'stroke-width': 2 }, bg)
        mk('line', { x1: x0 + 45, y1: 158, x2: x0 + 45, y2: 212, stroke: 'var(--screen-ink)', 'stroke-width': 3 }, bg) }
      if (s.item === 'lab') { mk('rect', { x: x0 + 14, y: 168, width: 62, height: 6, fill: 'var(--desk-top)' }, bg)
        for (let i = 0; i < 5; i++) mk('rect', { x: x0 + 20 + i * 11, y: 148 + (i % 2) * 4, width: 6, height: 20 - (i % 2) * 4, rx: 3, fill: i % 2 ? 'var(--s-called)' : 'var(--s-wait)', opacity: 0.7 }, bg) }
      if (s.item === 'pc' || s.item === 'till') { mk('rect', { x: x0 + 14, y: 160, width: 62, height: 40, rx: 3, fill: 'var(--paper)', stroke: 'var(--frame)', 'stroke-width': 1.5 }, bg)
        txt(bg, x0 + 45, 184, s.item === 'pc' ? 'Please wait' : 'Pay here', 'wall-t') }
      for (const c of s.counters) {
        const sx = c.staffX
        const d = mk('g', {}, fg)
        mk('rect', { x: sx + 16, y: FLOOR - 50, width: 56, height: 50, fill: 'var(--desk)' }, d)
        mk('rect', { x: sx + 12, y: FLOOR - 54, width: 64, height: 6, rx: 2, fill: 'var(--desk-top)' }, d)
        if (s.item === 'pc' || s.item === 'till') { mk('rect', { x: sx + 22, y: FLOOR - 74, width: 24, height: 17, rx: 2, fill: 'var(--screen)' }, d); mk('rect', { x: sx + 32, y: FLOOR - 58, width: 4, height: 4, fill: 'var(--screen)' }, d) }
        if (s.item === 'till') mk('rect', { x: sx + 50, y: FLOOR - 62, width: 18, height: 8, rx: 1, fill: 'var(--desk-top)', stroke: 'var(--frame)' }, d)
        if (s.item === 'lab') mk('path', { d: 'M' + (sx + 34) + ',' + (FLOOR - 56) + ' h16 M' + (sx + 42) + ',' + (FLOOR - 56) + ' v-8 l-5,-12 M' + (sx + 38) + ',' + (FLOOR - 78) + ' l6,-4', stroke: 'var(--frame)', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }, d)
        if (s.item === 'xray') mk('rect', { x: sx + 26, y: FLOOR - 64, width: 30, height: 10, rx: 2, fill: 'var(--screen)' }, d)
        if (s.counters.length > 1) txt(d, sx + 44, FLOOR - 18, String(c.number), 'scr-l', { style: 'fill:var(--frame)' })
        c.closedT = txt(fg, sx + 44, FLOOR - 98, 'CLOSED', 'closed-t')
        c.bar = mk('rect', { x: sx + 16, y: FLOOR - 92, width: 0, height: 4, rx: 2, fill: 'var(--s-serve)' }, fg)
        c.staffP = makePerson(R.staff, { shirt: 'var(--scrubs)', shirtDark: 'var(--scrubs-dark)', pants: 'var(--scrubs-dark)', skin: pick(SKINS), hair: pick(HAIR), cap: s.item === 'xray' || s.item === 'lab' ? 'var(--scrubs-dark)' : null })
        c.staffP.g.setAttribute('transform', 'translate(' + sx + ',' + FLOOR + ') scale(1.12)')
        pose(c.staffP, 'stand', 0, 1)
        c.bubble = mk('g', { class: 'bubble', opacity: 0 }, R.overlay)
        mk('rect', { x: sx - 6, y: FLOOR - 128, width: 76, height: 24, rx: 6 }, c.bubble)
        mk('path', { d: 'M' + (sx + 4) + ',' + (FLOOR - 104.5) + ' l2,10 l8,-10 z', fill: 'var(--surface)', stroke: 'var(--s-called)', 'stroke-width': 1.5 }, c.bubble)
        c.bubbleT = txt(c.bubble, sx + 32, FLOOR - 112, '', '')
        setOpen(c, c.open)
      }
      s.seats.forEach((seat) => { const sx = seat.x, c = mk('g', { transform: 'translate(0,' + (seat.y - FLOOR) + ')' }, seat.row ? R.seatsBack : R.seatsFront)
        mk('rect', { x: sx + 7, y: FLOOR - 48, width: 4, height: 30, rx: 2, fill: 'var(--chair)' }, c)
        mk('rect', { x: sx - 12, y: FLOOR - 22, width: 24, height: 5, rx: 2, fill: 'var(--chair)' }, c)
        mk('line', { x1: sx - 9, y1: FLOOR - 17, x2: sx - 9, y2: FLOOR, stroke: 'var(--chair)', 'stroke-width': 2.5 }, c)
        mk('line', { x1: sx + 9, y1: FLOOR - 17, x2: sx + 9, y2: FLOOR, stroke: 'var(--chair)', 'stroke-width': 2.5 }, c) })
    }
    GUARD = {}
    GUARD.P = makePerson(R.staff, { shirt: '#2F3E66', shirtDark: '#26324F', pants: '#1E2433', skin: pick(SKINS), hair: '#1A1A1A', cap: '#26324F', patch: true })
    GUARD.P.g.setAttribute('transform', 'translate(' + GUARD_X + ',' + FLOOR + ') scale(1.12)')
    pose(GUARD.P, 'stand', 0, -1)
    GUARD.bubble = mk('g', { class: 'bubble', opacity: 0 }, R.overlay)
    mk('rect', { x: GUARD_X - 74, y: FLOOR - 128, width: 84, height: 24, rx: 6 }, GUARD.bubble)
    mk('path', { d: 'M' + (GUARD_X - 8) + ',' + (FLOOR - 104.5) + ' l2,10 l8,-10 z', fill: 'var(--surface)', stroke: 'var(--s-called)', 'stroke-width': 1.5 }, GUARD.bubble)
    GUARD.t = txt(GUARD.bubble, GUARD_X - 32, FLOOR - 112, '', '')
    buildBoards()
  }

  function setOpen(c, open) {
    c.open = open
    c.staffP.g.setAttribute('opacity', open ? 1 : 0)
    c.closedT.setAttribute('opacity', open ? 0 : 1)
  }

  /* ---------- Patients ---------- */
  function createPatient(label, pri) {
    const P = makePerson(R.backPeople, { shirt: pick(SHIRTS), skin: pick(SKINS), hair: pri && Math.random() < 0.6 ? '#C9C9C9' : pick(HAIR), cane: pri && Math.random() < 0.6 })
    const badge = mk('g', { class: 'fbadge' }, P.g)
    mk('rect', { x: -19, y: -104, width: 38, height: 17, rx: 4 }, badge)
    const bt = txt(badge, 0, -91.5, label || '…', '')
    const p = Object.assign(P, { bt, badge, pri, label, x: DOOR_X, y: FLOOR, dir: 1, ph: rand(0, 6), way: [], alpha: 0, pose: 'stand', lane: 'back', st: null, counter: null, seat: null, actions: [], busy: false })
    people.push(p)
    return p
  }
  function setState(p, s) { p.state = s; p.g.setAttribute('class', 'p-' + s + (p.pri ? ' pri' : '')) }
  function setLabel(p, label) { p.label = label; p.bt.textContent = label }

  function goTo(p, x, y, face, cb) {
    const w = []
    const dx = x - p.x
    if (Math.abs(dx) > 60 && (p.y < FRONT - 1 || y < FRONT - 1)) {
      const sg = Math.sign(dx)
      if (p.y < FRONT - 1) w.push([p.x + sg * 18, FRONT])
      w.push([y < FRONT - 1 ? x - sg * 18 : x, FRONT])
    }
    w.push([x, y])
    p.way = w; p.face = face; p.onArrive = cb; p.pose = 'walk'
  }

  /** Free whatever spot p holds: seat, standing line, missed spot or counter. */
  function release(p) {
    if (p.seat) { p.seat.st.occ[p.seat.idx] = null; p.seat = null }
    if (p.st) {
      const q = p.st.queue.indexOf(p); if (q >= 0) p.st.queue.splice(q, 1)
      const m = p.st.missed.indexOf(p); if (m >= 0) p.st.missed.splice(m, 1)
    }
    if (p.counter && p.counter.current === p) { const c = p.counter; c.current = null; c.svcEnd = 0; c.bar.setAttribute('width', 0) }
    p.counter = null
  }

  function waitSpot(st, p) {
    const idx = st.occ.indexOf(null)
    if (idx >= 0) { st.occ[idx] = p; p.seat = { st, idx }; return [st.seats[idx].x, st.seats[idx].y] }
    const n = st.queue.filter((q) => !q.seat && q !== p).length
    return [st.seatsX0 + 20 + Math.min(n, 5) * 24, FRONT]
  }
  // Missed (skipped) patients stand in the front lane beside the seats, a badge-width apart.
  const missedSpot = (st) => [st.seatsX0 - 30 - Math.min(st.missed.length, 2) * 42, FRONT]

  function sendToWaiting(p, st, done) {
    release(p)
    p.st = st
    const [x, y] = waitSpot(st, p)
    st.queue.push(p)
    setState(p, 'walking')
    goTo(p, x, y, -1, () => { p.pose = p.seat ? 'sit' : 'stand'; setState(p, 'waiting'); done && done() })
  }

  /** Flash the department screen and the staff bubble, then walk p to the counter. */
  function callTo(p, st, c, done) {
    release(p)
    p.st = st; p.counter = c
    if (c.current && c.current !== p) c.current = null // the previous patient is already on their way
    c.current = p
    setState(p, 'called')
    c.bubbleT.textContent = p.label + '!'; c.bubble.setAttribute('opacity', 1)
    flash(st)
    c.staffWave = T + 1.5
    at(1.3, () => {
      c.bubble.setAttribute('opacity', 0)
      goTo(p, c.spot, FLOOR, -1, () => {
        p.pose = 'stand'; setState(p, 'serving')
        c.svcStart = T; c.svcEnd = 0
        done && done()
      })
    })
  }
  function flash(st) { st.flash.classList.remove('on'); void st.flash.getBBox(); st.flash.classList.add('on') }

  function leave(p, done) {
    release(p)
    p.st = null
    setState(p, 'leaving')
    goTo(p, DOOR_X, FLOOR, -1, () => {
      p.leavingFade = true
      at(0.5, () => { p.gone = true; p.g.remove(); done && done() })
    })
  }

  /** Door → kiosk (guard helps) → number printed. Serialized: one patient at the kiosk at a time. */
  function viaKiosk(p, label, done) {
    setState(p, 'arriving')
    const go = () => {
      // A burst of arrivals would back up for minutes: past a few seconds, skip the kiosk scene.
      if (kioskBusy - T > 8) { setLabel(p, label); done(); return }
      if (kioskBusy > T) { at(kioskBusy - T + 0.3, go); return }
      kioskBusy = T + 3.4
      goTo(p, KIOSK_SPOT, FLOOR, 1, () => {
        p.pose = 'hand'; GUARD.busy = T + 2
        GUARD.t.textContent = p.pri ? 'Priority lane' : 'Regular lane'; GUARD.bubble.setAttribute('opacity', 1)
        KIOSK.screen.setAttribute('opacity', '0.9')
        at(0.8, () => KIOSK.ticket.setAttribute('height', '12'))
        at(1.8, () => {
          KIOSK.screen.setAttribute('opacity', '0.35'); KIOSK.ticket.setAttribute('height', '0'); GUARD.bubble.setAttribute('opacity', 0)
          setLabel(p, label)
          done()
        })
      })
    }
    at(0.5, go)
  }

  /* ---------- Per-patient action queues ---------- */
  function enqueue(p, action) { p.actions.push(action); runNext(p) }
  function runNext(p) {
    if (p.busy || !p.actions.length || p.gone) return
    p.busy = true
    p.actions.shift()(() => { p.busy = false; runNext(p) })
  }
  const counterFor = (st, pointId) => st.counters.find((c) => c.pointId === pointId) || st.counters[0]

  function applyEvents(evts, data) {
    for (const e of evts) {
      const t = e.t, st = byCode[t.department]
      if (!st && e.type !== 'leave') continue
      if (e.type === 'arrive') {
        const p = createPatient(e.kiosk ? null : t.number, t.priority)
        if (!e.kiosk) setLabel(p, t.number)
        p.key = t.number
        enqueue(p, (done) => {
          const then = () => { log(e.kiosk ? `The guard helps a patient take ${t.priority ? 'priority' : 'regular'} number ${t.number} at the kiosk.` : `${t.number} comes in and goes to ${st.name}.`); sendToWaiting(p, st, done) }
          if (e.kiosk) viaKiosk(p, t.number, then); else { setState(p, 'walking'); then() }
        })
        continue
      }
      const p = people.find((q) => !q.gone && q.key === e.number)
      if (!p) continue
      if (e.type === 'transfer') enqueue(p, (done) => { const from = byCode[e.from]; log(`${from ? from.name : 'A department'} transfers ${t.number} to ${st.name}.`); p.slip.setAttribute('opacity', 1); sendToWaiting(p, st, done) })
      else if (e.type === 'call') enqueue(p, (done) => { const c = counterFor(st, t.point_id); log(`${st.name}${st.counters.length > 1 ? ` ${st.unit} ${c.number}` : ''} calls ${t.number}${t.priority ? ' (priority)' : ''}.`); callTo(p, st, c, done) })
      else if (e.type === 'recall') enqueue(p, (done) => { const c = p.counter || counterFor(st, t.point_id); log(`${st.name} calls ${t.number} again.`); c.bubbleT.textContent = t.number + '!'; c.bubble.setAttribute('opacity', 1); flash(st); c.staffWave = T + 1.5; at(1.3, () => { c.bubble.setAttribute('opacity', 0); done() }) })
      else if (e.type === 'skip') enqueue(p, (done) => { log(`${t.number} didn't come to ${st.name} and is marked missed.`); release(p); p.st = st; const [x, y] = missedSpot(st); st.missed.push(p); setState(p, 'walking'); goTo(p, x, y, -1, () => { setState(p, 'missed'); done() }) })
      else if (e.type === 'requeue') enqueue(p, (done) => { log(`${t.number} goes back to the ${st.name} waiting area.`); sendToWaiting(p, st, done) })
      else if (e.type === 'leave') enqueue(p, (done) => { log(`${t.number} is done and leaves.`); p.slip.setAttribute('opacity', 1); leave(p, done) })
    }
    if (people.some((p) => p.actions.length > BACKLOG_MAX)) placeAll(data, 'Catching up with the queue.')
  }

  /** Put everyone exactly where the server says, no animation (first load, resync, catch-up). */
  function placeAll(data, message) {
    events = []; kioskBusy = 0
    for (const p of people) p.g.remove()
    people = []
    R.backPeople.innerHTML = ''; R.rowPeople.innerHTML = ''; R.frontPeople.innerHTML = ''
    for (const st of ST) { st.queue = []; st.missed = []; st.occ = st.seats.map(() => null); st.lastQ = null
      for (const c of st.counters) { c.current = null; c.svcEnd = 0; c.bar.setAttribute('width', 0); c.bubble.setAttribute('opacity', 0) } }
    GUARD.bubble && GUARD.bubble.setAttribute('opacity', 0)
    let waiting = 0, serving = 0
    for (const t of data.tickets) {
      const st = byCode[t.department]; if (!st) continue
      const p = createPatient(t.number, t.priority); p.key = t.number; p.st = st; p.alpha = 1
      if (t.status === 'serving') {
        const c = counterFor(st, t.point_id); c.current = p; p.counter = c; c.svcStart = T
        Object.assign(p, { x: c.spot, y: FLOOR, dir: -1, pose: 'stand' }); setState(p, 'serving'); serving++
      } else if (t.status === 'skipped') {
        const [x, y] = missedSpot(st); st.missed.push(p)
        Object.assign(p, { x, y, dir: -1, pose: 'stand' }); setState(p, 'missed')
      } else {
        const [x, y] = waitSpot(st, p); st.queue.push(p)
        Object.assign(p, { x, y, dir: -1, pose: p.seat ? 'sit' : 'stand' }); setState(p, 'waiting'); waiting++
      }
    }
    log(message || `Showing the queue as it is now: ${waiting} waiting, ${serving} being served.`, true)
  }

  /* ---------- Live polling ---------- */
  async function poll() {
    if (!alive) return
    try {
      const raw = await opts.load()
      if (!alive) return
      lastRaw = raw
      stats = raw.stats
      // A saved/linked list that is already in setup order (e.g. ?dept=INF,LAB) is a selection, not a custom order.
      if (order) { const setup = raw.departments.map((d) => d.code).filter((c) => order.includes(c)); if (setup.join() === order.filter((c) => setup.includes(c)).join()) order = null }
      buildPicker(raw.departments)
      ingest(view(raw), Date.now() - lastGoodPoll)
      lastGoodPoll = Date.now()
      setLive(true)
    } catch (err) {
      setLive(false, err?.response?.data?.message)
    } finally {
      if (alive) pollTimer = setTimeout(poll, POLL_MS)
    }
  }

  /** Departments in this screen's order (setup order when none is set; new departments go last). */
  function ordered(departments) {
    if (!order) return departments
    const pos = new Map(order.map((c, i) => [c, i]))
    return departments.map((d, i) => [d, pos.has(d.code) ? pos.get(d.code) : order.length + i]).sort((a, b) => a[1] - b[1]).map(([d]) => d)
  }

  /** The payload limited to the picked departments, in the picked order (a ticket moving to a hidden one walks out). */
  function view(raw) {
    const all = ordered(raw.departments)
    const shown = selected && all.some((d) => selected.has(d.code)) ? all.filter((d) => selected.has(d.code)) : all
    const codes = new Set(shown.map((d) => d.code))
    return { ...raw, departments: shown, tickets: raw.tickets.filter((t) => codes.has(t.department)) }
  }

  function ingest(data, gap, message) {
    const key = data.departments.map((d) => d.code + ':' + d.points.map((p) => p.id).join('.')).join('|')
    if (key !== layoutKey) { layoutKey = key; buildScene(data.departments); placeAll(data, message) }
    else if (!snapshot || gap > RESYNC_GAP_MS) placeAll(data, snapshot ? 'Back in sync with the queue.' : undefined)
    else applyEvents(diff(byNumber(snapshot.tickets), byNumber(data.tickets), data.server_time), data)
    // Windows opening/closing during the day.
    for (const d of data.departments) { const st = byCode[d.code]; if (!st) continue
      for (const pt of d.points) { const c = st.counters.find((x) => x.pointId === pt.id); if (c && c.open !== pt.is_open) setOpen(c, pt.is_open) } }
    snapshot = data
  }

  /* ---------- Department picker (header) ---------- */
  function buildPicker(departments) {
    const list = ordered(departments)
    const key = list.map((d) => d.code + d.name + d.icon).join('|')
    if (key !== pickKey) {
      pickKey = key
      R.pickList.innerHTML = ''
      list.forEach((d, i) => {
        const row = el('div', 'f-pick-row'); row.dataset.code = d.code; row.draggable = true
        const grip = el('span', 'ms f-pick-grip', 'drag_indicator'); grip.title = 'Drag to move'
        const label = el('label', 'f-pick-label')
        const box = el('input'); box.type = 'checkbox'; box.value = d.code
        const ic = el('span', 'f-pick-icon'); ic.appendChild(el('span', 'ms', d.icon || 'medical_services'))
        label.append(box, ic, el('span', null, d.name))
        box.onchange = () => toggle(d.code, box.checked)
        const up = el('button', 'f-pick-move'); up.type = 'button'; up.title = `Move ${d.name} left`; up.appendChild(el('span', 'ms', 'arrow_upward')); up.disabled = i === 0
        const down = el('button', 'f-pick-move'); down.type = 'button'; down.title = `Move ${d.name} right`; down.appendChild(el('span', 'ms', 'arrow_downward')); down.disabled = i === list.length - 1
        up.onclick = () => move(d.code, i - 1)
        down.onclick = () => move(d.code, i + 1)
        // Drag and drop (mouse): drop above or below the row under the pointer.
        row.ondragstart = (e) => { dragCode = d.code; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', d.code) }
        row.ondragend = () => { dragCode = null; row.classList.remove('dragging'); clearDropMarks() }
        row.ondragover = (e) => { if (!dragCode || dragCode === d.code) return; e.preventDefault(); const after = e.offsetY > row.offsetHeight / 2; clearDropMarks(); row.classList.add(after ? 'drop-after' : 'drop-before') }
        row.ondrop = (e) => { e.preventDefault(); if (!dragCode || dragCode === d.code) return; const after = e.offsetY > row.offsetHeight / 2; const from = list.findIndex((x) => x.code === dragCode); let to = i + (after ? 1 : 0); if (from < to) to--; move(dragCode, to) }
        row.append(grip, label, up, down)
        R.pickList.appendChild(row)
      })
    }
    syncPicker(departments)
  }
  let dragCode = null
  const clearDropMarks = () => R.pickList.querySelectorAll('.drop-before, .drop-after').forEach((r) => r.classList.remove('drop-before', 'drop-after'))
  function syncPicker(departments) {
    const shown = view({ departments, tickets: [] }).departments.map((d) => d.code)
    const all = shown.length === departments.length
    R.pickList.querySelectorAll('input').forEach((b) => {
      b.checked = shown.includes(b.value)
      b.disabled = b.checked && shown.length === 1 // keep at least one department on screen
    })
    R.pickLbl.textContent = all ? 'All departments' : `Departments · ${shown.length} of ${departments.length}`
    R.pickAll.disabled = all
    R.pickReset.disabled = !order
  }
  function toggle(code, on) {
    const all = lastRaw.departments.map((d) => d.code)
    const cur = new Set(selected ? all.filter((c) => selected.has(c)) : all)
    if (on) cur.add(code); else cur.delete(code)
    if (!cur.size) return syncPicker(lastRaw.departments)
    const next = cur.size === all.length ? null : cur
    apply(next, order, next ? null : 'Now showing all departments.')
  }
  /** Move a department to position `to` in the full list (shown or not). */
  function move(code, to) {
    const list = ordered(lastRaw.departments).map((d) => d.code)
    const from = list.indexOf(code)
    if (from < 0 || to < 0 || to >= list.length || to === from) return
    list.splice(to, 0, ...list.splice(from, 1))
    const setup = lastRaw.departments.map((d) => d.code)
    apply(selected, list.join() === setup.join() ? null : list, 'Order changed.')
  }
  function apply(nextSelected, nextOrder, message) {
    selected = nextSelected; order = nextOrder
    const shown = view(lastRaw).departments
    opts.onChange?.({ shown: selected || order ? shown.map((d) => d.code) : null, order: order ? [...order] : null })
    buildPicker(lastRaw.departments)
    snapshot = null // new layout: place everyone directly, no replay
    ingest(view(lastRaw), 0, message || `Now showing ${shown.map((d) => d.name).join(', ')}.`)
  }
  const openPicker = (open) => { R.pickPanel.hidden = !open; R.pickBtn.setAttribute('aria-expanded', open) }
  R.pickBtn.onclick = (e) => { e.stopPropagation(); openPicker(R.pickPanel.hidden) }
  R.pickAll.onclick = () => apply(null, order, 'Now showing all departments.')
  R.pickReset.onclick = () => apply(selected, null, 'Back to the Admin → Departments order.')
  R.pickPanel.onclick = (e) => e.stopPropagation()
  const closeOutside = () => openPicker(false)
  // Esc closes the picker first, then the Activity panel.
  const closeOnEsc = (e) => { if (e.key !== 'Escape') return; if (!R.pickPanel.hidden) openPicker(false); else if (actOpen) openActivity(false) }

  /* ---------- Activity panel (slides in from the right, over the page) ---------- */
  let actOpen = false, unread = 0
  function openActivity(open) {
    actOpen = open
    R.drawer.classList.toggle('open', open)
    R.drawer.setAttribute('aria-hidden', !open)
    R.actBtn.setAttribute('aria-expanded', open)
    if (open) unread = 0
    showUnread()
    opts.onActivity?.(open)
  }
  function showUnread() {
    R.actCount.hidden = actOpen || !unread
    R.actCount.textContent = unread > 99 ? '99+' : String(unread)
  }
  R.actBtn.onclick = () => openActivity(!actOpen)
  R.actClose.onclick = () => openActivity(false)
  if (opts.activityOpen) openActivity(true)
  document.addEventListener('click', closeOutside)
  document.addEventListener('keydown', closeOnEsc)
  function setLive(ok, message) {
    R.live.className = 'live' + (ok ? '' : ' off')
    R.live.lastChild.textContent = ok ? 'Live' : 'Reconnecting…'
    R.notice.textContent = ok ? '' : (message || '')
  }

  /* ---------- Panels ---------- */
  function buildBoards() {
    const b = R.boards; b.innerHTML = ''
    for (const st of ST) {
      const d = el('div', 'fboard')
      const head = el('div', 'fboard-head'); const ic = el('span', 'fboard-icon'); ic.appendChild(el('span', 'ms', st.icon || 'medical_services'))
      head.append(ic, el('h3', null, st.name))
      d.append(head, el('span', 'lbl', 'Now serving'), el('span', 'num', '—'), el('span', 'lbl', 'Waiting'), el('div', 'chips'))
      st.board = d; st.lastQ = null; st.lastNow = null; b.appendChild(d)
    }
  }
  /** quiet: status lines (placing everyone) don't count as new activity on the closed panel's button. */
  function log(msg, quiet) {
    if (!quiet && !actOpen) { unread++; showUnread() }
    const li = el('li'); const time = el('time', null, new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/ [AP]M/, ''))
    li.append(time, el('span', null, msg))
    R.log.prepend(li)
    while (R.log.children.length > LOG_MAX) R.log.lastChild.remove()
  }
  function renderUI() {
    // Like the TV board: big time, date underneath.
    const nowD = new Date()
    const clock = nowD.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    const sub = nowD.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    if (R.clock.textContent !== clock) R.clock.textContent = clock
    if (R.clockLbl.textContent !== sub) R.clockLbl.textContent = sub
    for (const st of ST) {
      const now = st.counters.filter((c) => c.current).map((c) => `${st.counters.length > 1 ? c.number + ':' : ''}${c.current.label}:${c.current.state}`).join(',')
      if (st.lastNow !== now) {
        st.lastNow = now
        const n = st.board.querySelector('.num'); n.textContent = ''
        const cur = st.counters.filter((c) => c.current)
        if (!cur.length) n.textContent = '—'
        cur.forEach((c) => { const s = el('span', c.current.state === 'serving' ? 'serving' : 'calling'); if (st.counters.length > 1) s.append(el('small', null, `${st.unit} ${c.number}`)); s.append(c.current.label); n.appendChild(s) })
        // The big department screen shows the latest call.
        const latest = cur.slice().sort((a, b) => (b.svcStart || 0) - (a.svcStart || 0))[0]
        const callee = cur.find((c) => c.current.state === 'called') || latest
        st.screenNum.textContent = callee ? callee.current.label : '—'
        st.screenNum.setAttribute('class', 'scr-n' + (callee ? (callee.current.state === 'serving' ? ' serving' : ' calling') : ''))
      }
      const q = st.queue.map((p) => p.label + (p.state === 'waiting' ? '' : '*')).join(',') + '|' + st.missed.map((p) => p.label).join(',')
      if (st.lastQ !== q) {
        st.lastQ = q
        const c = st.board.querySelector('.chips'); c.innerHTML = ''
        if (!st.queue.length && !st.missed.length) c.appendChild(el('span', 'empty', 'No one waiting'))
        st.queue.forEach((p) => { const e = el('span', 'chip' + (p.pri ? ' pri' : '') + (p.state === 'waiting' ? '' : ' walk'), p.label); e.title = p.state === 'waiting' ? 'Waiting' : 'Walking to the waiting area'; c.appendChild(e) })
        st.missed.forEach((p) => { const e = el('span', 'chip missed', p.label); e.title = 'Missed (skipped)'; c.appendChild(e) })
      }
    }
    const inside = people.filter((p) => !p.gone).length
    const t = stats ? `Tickets issued today: ${stats.issued} · Finished: ${stats.done} · In the building now: ${inside}` : `In the building now: ${inside}`
    if (R.stats.textContent !== t) R.stats.textContent = t
  }

  /* ---------- Frame loop (30 fps cap) ---------- */
  function step(dt) {
    T += dt
    events.sort((a, b) => a.t - b.t)
    while (events.length && events[0].t <= T) events.shift().fn()
    for (const st of ST) for (const c of st.counters) {
      if (c.svcEnd) { const f = Math.min(1, (T - c.svcStart) / (c.svcEnd - c.svcStart)); c.bar.setAttribute('width', (56 * f).toFixed(1)) }
      const busy = c.current && c.current.state === 'serving'
      if (c.open) pose(c.staffP, busy ? 'work' : (c.staffWave > T ? 'hand' : 'stand'), T * 6, 1)
    }
    if (GUARD.P) pose(GUARD.P, GUARD.busy > T ? 'hand' : 'stand', 0, -1)
    let nearDoor = false
    for (const p of people) {
      if (p.gone) continue
      if (p.alpha < 1 && !p.leavingFade) p.alpha = Math.min(1, p.alpha + dt * 2.5)
      if (p.leavingFade) p.alpha = Math.max(0, p.alpha - dt * 2.5)
      if (p.way.length) {
        let budget = WALK * dt * (p.pri ? 0.8 : 1)
        while (budget > 0 && p.way.length) {
          const [tx, ty] = p.way[0], dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy)
          if (Math.abs(dx) > 0.5) p.dir = dx > 0 ? 1 : -1
          if (d <= budget) { p.x = tx; p.y = ty; p.way.shift(); budget -= d
            if (!p.way.length) { p.dir = p.face || p.dir; p.pose = 'stand'; if (p.onArrive) { const f = p.onArrive; p.onArrive = null; f() } } }
          else { p.x += dx / d * budget; p.y += dy / d * budget; budget = 0 }
        }
        p.ph += dt * 9 * (p.pri ? 0.8 : 1)
      }
      if (Math.abs(p.x - DOOR_X) < 45 && p.y < FRONT - 1) nearDoor = true
      const lane = p.y > (FLOOR + FRONT) / 2 ? 'front' : (p.y < FLOOR - 4 ? 'row' : 'back')
      if (p.lane !== lane) { (lane === 'front' ? R.frontPeople : lane === 'row' ? R.rowPeople : R.backPeople).appendChild(p.g); p.lane = lane }
      const s = 1.12 + (p.y - FLOOR) / (FRONT - FLOOR) * 0.1
      const lift = (p.pose === 'sit' && p.seat) ? [0, -16, -18, -34][p.seat.st.seats[p.seat.idx].tier] : 0
      if (p.lift !== lift) { p.lift = lift; p.badge.setAttribute('transform', 'translate(0,' + lift + ')') }
      const tr = 'translate(' + p.x.toFixed(1) + ',' + p.y.toFixed(1) + ') scale(' + s.toFixed(3) + ')'
      if (p.lastTr !== tr) { p.lastTr = tr; p.g.setAttribute('transform', tr) }
      const op = p.alpha.toFixed(2)
      if (p.lastOp !== op) { p.lastOp = op; p.g.setAttribute('opacity', op) }
      pose(p, p.pose, p.ph, p.dir)
    }
    if (doorL) {
      doorOpen += ((nearDoor ? 1 : 0) - doorOpen) * Math.min(1, dt * 6)
      doorL.setAttribute('x', (22 - doorOpen * 30).toFixed(1)); doorR.setAttribute('x', (59 + doorOpen * 30).toFixed(1))
    }
    // Patients who left are dropped completely.
    people = people.filter((p) => !p.gone)
  }
  function loop(ts) {
    if (!alive) return
    raf = requestAnimationFrame(loop)
    if (ts - lastFrame < FRAME_MS - 1) return
    lastFrame = ts
    if (lastTs === null) lastTs = ts
    const dt = Math.min((ts - lastTs) / 1000, 0.1); lastTs = ts
    if (!ST.length) return
    step(dt); renderUI()
  }

  poll()
  raf = requestAnimationFrame(loop)

  return function destroy() {
    alive = false; clearTimeout(pollTimer); cancelAnimationFrame(raf)
    document.removeEventListener('click', closeOutside); document.removeEventListener('keydown', closeOnEsc)
    root.innerHTML = ''
  }
}
