import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import api from '../api'
import { Icon } from '../components/ui'
import { timeOf } from '../format'
import '../board.css'

/*
 * TV display board. Public — no login. Design base 1920×1080, scaled to fill.
 *
 * Three modes:
 *  - Paired: the PC has a device token (from Admin → Displays → Add display).
 *    Settings come from the server with each heartbeat and apply live; admins
 *    can Reload / Identify it remotely.
 *  - URL: no token but ?dept=… (or ?ads=…) given — the original per-TV URL setup.
 *  - Pairing: no token and no ?dept= (or ?pair=1) — shows a code to enter in Admin.
 *
 * URL options (URL mode):
 *   ?dept=OPD | CSH,LAB | ALL     departments shown (default ALL)
 *   ?ads=/ads/a.jpg,/ads/b.mp4    ad playlist (images every adSeconds, videos play to end)
 *   ?adSound=0 (mute video ads)  ?adVolume=0.8 (0–1; muted while a number is announced)
 *   ?adSeconds=8  ?showAds=0  ?repeat=0 (say each call once)  ?rate=0.9 (voice speed)
 * Always:  ?host=&ip=&mac= (the PC's name/address, set by start-board.bat)   ?pair=1 (forget pairing, pair again)
 */
const params = new URLSearchParams(window.location.search)
const HOST = params.get('host') || ''
// Reported by the TV launcher (start-board.bat): the server can't see the PC's real
// address from behind Docker Desktop, and Wake-on-LAN needs the MAC.
const PC_IP = params.get('ip') || null
const PC_MAC = params.get('mac') || null
const TOKEN_KEY = 'mmg-display-token'
const BOARD_VERSION = '2.1.0' // 2.1: synced ads
const HEARTBEAT_MS = 5000
const isVideo = (src) => /\.(mp4|webm|mov|m4v|ogg)(\?|$)/i.test(src)

// Only on /board: App imports every page at startup, so without the path check this
// ran on /kiosk?pair=1 too (stripping the kiosk's ?pair=1 and deleting the board token).
if (window.location.pathname === '/board' && params.has('pair')) {
  try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
  // Drop ?pair=1 from the address so a later reload (e.g. Admin → Reload) keeps the pairing.
  params.delete('pair')
  const qs = params.toString()
  window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''))
}
const storedToken = () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }

/** Settings for URL mode (and the defaults before a paired board's first heartbeat). */
const URL_CONFIG = {
  dept: params.get('dept') || 'ALL',
  showAds: params.get('showAds') !== '0',
  adSeconds: Math.min(60, Math.max(3, Number(params.get('adSeconds')) || 8)),
  repeat: params.get('repeat') !== '0',
  adSound: params.get('adSound') !== '0',
  adVolume: Math.min(1, Math.max(0, Number(params.get('adVolume') ?? 0.8) || 0)),
  rate: Math.min(1.3, Math.max(0.6, Number(params.get('rate')) || 0.9)),
  ads: (params.get('ads') || '').split(',').map((x) => x.trim()).filter(Boolean)
    .map((src) => ({ type: isVideo(src) ? 'video' : 'image', src, seconds: null })),
  sync: false, // a playlist setting: paired boards only
}
// Where the ads were, so a page reload (Admin → Reload, F5) carries on from there. Session
// storage survives a reload but not a Chrome restart, and a spot older than RESUME_FOR_MS is
// ignored, so a morning boot always starts the playlist from the beginning.
const RESUME_KEY = 'mmg-board-ad-resume'
const RESUME_FOR_MS = 120000
const readResume = () => {
  try {
    const r = JSON.parse(sessionStorage.getItem(RESUME_KEY))
    return r && Date.now() - r.at < RESUME_FOR_MS ? r : null
  } catch { return null }
}

const PLACEHOLDER_ADS = [1, 2, 3].map((i) => ({ type: 'ph', label: `ad ${i} · photo or video`, icon: i === 2 ? 'movie' : 'image' }))

/** Heartbeat settings → board config. */
function serverConfig(st) {
  return {
    dept: st.departments === 'ALL' ? 'ALL' : st.departments.join(','),
    showAds: st.show_ads,
    adSeconds: 8,
    repeat: st.repeat,
    adSound: st.ad_sound,
    adVolume: Math.min(1, Math.max(0, st.ad_volume / 100)),
    rate: st.voice_rate,
    ads: st.ads.map((a) => ({ type: a.type, src: a.src, seconds: a.seconds, duration: a.duration ?? null })),
    sync: !!st.sync,
  }
}
/**
 * Window tile sizes for 1–3 department boards, where the tiles share the left column
 * under the Now Calling card (`room` board pixels). Rows are at most 150px; with more
 * windows or less room they shrink and the text shrinks with them. Narrow columns
 * (3 departments, or 3 tiles side by side) use a smaller number so "R-123" still
 * fits beside the label.
 */
function tileSize(nDepts, rows, cols, room) {
  const narrow = nDepts === 3 || cols >= 3
  const gap = nDepts > 1 ? 12 : 16
  const row = Math.max(30, Math.min(150, Math.floor((room - gap * (rows - 1)) / Math.max(rows, 1))))
  const k = row / 150
  return {
    row,
    no: Math.round((narrow ? 64 : 84) * Math.max(k * 1.1, 0.4)),
    label: Math.round((narrow ? 24 : 30) * Math.max(k, 0.6)),
    tag: k < 0.75 ? 14 : k < 1 ? 16 : narrow ? 18 : 20,
    pad: k < 0.6 ? '4px 14px' : k < 1 ? '10px 18px' : '18px 26px',
    stack: row < 80, // too short for label over tag: put them side by side
  }
}

const POLL_MS = 2000
const W = 1920
const H = 1080

const TYPE_NAMES = { senior: 'Senior Citizen', pwd: 'PWD', regular: 'Regular' }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Resolve when `p` settles or after `ms`, whichever is first. Never rejects. */
const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), sleep(ms)])

/**
 * Prefer an installed (local) English voice: network voices like "Google US
 * English" need internet and are the ones that go silent after long idle.
 */
function pickVoice() {
  const en = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang))
  const us = en.filter((v) => /en-US/i.test(v.lang))
  const female = (list) => list.find((v) => /female|zira|samantha|aria|jenny/i.test(v.name))
  const local = (list) => list.filter((v) => v.localService)
  return female(local(us)) || local(us)[0] || female(local(en)) || local(en)[0] || female(us) || us[0] || en[0] || null
}

/**
 * The "Please proceed to" chip. Its text shrinks until it fits on one line ("Admitting
 * Section", "Emergency Room"), down to MIN_FIT of the normal size; only longer still does it wrap.
 */
const MIN_FIT = 0.4
function ProceedChip({ text }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const fit = () => {
      el.style.fontSize = ''
      el.style.whiteSpace = 'nowrap'
      const cs = getComputedStyle(el)
      const base = parseFloat(cs.fontSize)
      const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
      const room = el.parentElement.clientWidth - pad
      const need = el.scrollWidth - pad
      if (need <= room) return
      const scale = room / need
      el.style.fontSize = `${Math.floor(base * Math.max(scale, MIN_FIT))}px`
      if (scale < MIN_FIT) el.style.whiteSpace = '' // still too long: wrap at the smallest size
    }
    fit()
    document.fonts?.ready.then(fit) // widths change once the board font has loaded
    const ro = new ResizeObserver(fit) // card size changes with the layout (departments, ads)
    ro.observe(el.parentElement)
    return () => ro.disconnect()
  }, [text])
  return <span ref={ref} className="b-hero-chip">{text}</span>
}

/** Short all-caps names are spelled out: "OPD" → "O P D". */
const spell = (name) => (/^[A-Z]{2,5}$/.test(name) ? name.split('').join(' ') : name)

/** Where a call sends the patient: "Window 1", or the place for departments without windows. */
const whereTo = (call) => call.place || `${call.unit_label} ${call.point_number}`

/** "Now calling R, 0 6 1. Please proceed to O P D, Window 1." / "… Please proceed to Emergency Room." */
function phrase(call) {
  const [letter, digits] = call.number.split('-')
  const to = call.place ? spell(call.place) : `${spell(call.department_name)}, ${call.unit_label} ${call.point_number}`
  return `Now calling ${letter}, ${digits.split('').join(' ')}. Please proceed to ${to}.`
}

export default function BoardPage() {
  const [mode, setMode] = useState(() => (storedToken() ? 'paired' : params.has('dept') || params.has('ads') ? 'url' : 'pairing'))
  const [cfg, setCfg] = useState(URL_CONFIG)
  const cfgRef = useRef(URL_CONFIG)
  const [identify, setIdentify] = useState(null) // { name, ip, until }
  const [data, setData] = useState(null)
  const [online, setOnline] = useState(true)
  const [started, setStarted] = useState(false)
  const [pulse, setPulse] = useState(false)
  const [hero, setHero] = useState(null) // call being announced
  const [lit, setLit] = useState(null)
  const [now, setNow] = useState(new Date())
  const [adIdx, setAdIdx] = useState(0)
  const [view, setView] = useState({ vw: window.innerWidth, vh: window.innerHeight })

  const lastSeen = useRef(null)
  const queue = useRef([])
  const busy = useRef(false)
  const audio = useRef(null)
  const startedRef = useRef(false)
  const blinkTimer = useRef()
  const videos = useRef({})
  const adMuted = useRef(true)
  const busySince = useRef(0)
  const inFlight = useRef(0) // start time of the request in flight, 0 = none

  // ---------- sound ----------
  // Long idle is where TV boards break: the browser suspends (or closes) the
  // AudioContext and Chrome's speech engine can wedge. Every announcement first
  // makes sure both are alive, and nothing in here is allowed to hang or throw.
  const audioReady = async () => {
    let ctx = audio.current
    if (!ctx) return null
    if (ctx.state === 'closed') {
      ctx = audio.current = new (window.AudioContext || window.webkitAudioContext)()
    }
    if (ctx.state !== 'running') await withTimeout(ctx.resume(), 1000)
    return ctx.state === 'running' ? ctx : null
  }

  const tone = async () => {
    const ctx = await audioReady()
    if (!ctx) return
    // Two-note chime E5 → C5, sine + 2nd harmonic.
    for (const [freq, t0] of [[659.25, 0], [523.25, 0.55]]) {
      [1, 2].forEach((h, i) => {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        const st = ctx.currentTime + t0
        o.type = 'sine'
        o.frequency.value = freq * h
        g.gain.setValueAtTime(0.0001, st)
        g.gain.exponentialRampToValueAtTime(i ? 0.08 : 0.35, st + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, st + 1.1)
        o.connect(g).connect(ctx.destination)
        o.start(st)
        o.stop(st + 1.2)
      })
    }
    await sleep(1500)
  }

  const speak = (text) => new Promise((resolve) => {
    try {
      // We never overlap utterances, so anything still speaking/pending here is a
      // wedged leftover — clear it, and un-pause the engine, before speaking.
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel()
      speechSynthesis.resume()
      const u = new SpeechSynthesisUtterance(text)
      u.lang = 'en-US'
      u.rate = cfgRef.current.rate
      const v = pickVoice()
      if (v) u.voice = v
      // Generous for the text length; if the engine never reports back, cancel and move on.
      const fallback = setTimeout(() => { try { speechSynthesis.cancel() } catch { /* ignore */ } resolve() }, 4000 + text.length * 120)
      u.onend = u.onerror = () => { clearTimeout(fallback); resolve() }
      speechSynthesis.speak(u)
    } catch { resolve() }
  })

  // ---------- announcement queue (never overlapping) ----------
  // A failure in sound must never stall the queue: every step is caught and the
  // queue always moves on. busySince feeds the watchdog below as a last resort.
  const next = useCallback(async () => {
    const call = queue.current.shift()
    if (!call) { busy.current = false; setHero(null); return }
    busy.current = true
    const token = Date.now() // identifies this run; the watchdog replaces it if it wedges
    busySince.current = token
    setHero(call)
    setLit(`${call.department_code}-${call.place ? 0 : call.point_number}`) // a place has one tile (0)

    let k = 0
    clearInterval(blinkTimer.current)
    setPulse(true)
    blinkTimer.current = setInterval(() => {
      k++
      setPulse(k % 2 === 0)
      if (k >= 5) { clearInterval(blinkTimer.current); setPulse(false) }
    }, 450)

    try {
      if (startedRef.current) {
        await withTimeout(tone(), 4000)
        const text = phrase(call)
        await speak(text)
        if (cfgRef.current.repeat) { await sleep(500); await speak(text) }
      }
    } catch { /* sound failed — still show the call and keep the queue moving */ }

    setTimeout(() => {
      if (busySince.current !== token) return // the watchdog already moved on
      setLit(null)
      next()
    }, 1500)
  }, [])

  // Watchdog: if one announcement has been "in progress" for over a minute,
  // something wedged — reset the speech engine and continue with the queue.
  useEffect(() => {
    const id = setInterval(() => {
      if (busy.current && Date.now() - busySince.current > 60000) {
        try { speechSynthesis.cancel() } catch { /* ignore */ }
        busySince.current = 0
        setLit(null)
        next()
      }
    }, 5000)
    return () => clearInterval(id)
  }, [next])

  // Idle keep-alive: while nothing is being announced, clear any wedged speech
  // and wake a suspended AudioContext every few minutes, so the first call after
  // a quiet hour works like the rest.
  useEffect(() => {
    const id = setInterval(() => {
      if (!startedRef.current || busy.current) return
      try {
        if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel()
        speechSynthesis.resume()
      } catch { /* ignore */ }
      audioReady().catch(() => {})
    }, 3 * 60000)
    return () => clearInterval(id)
  }, [])

  const announce = useCallback((call) => {
    queue.current.push(call)
    if (!busy.current) next()
  }, [next])

  // ---------- data ----------
  // One request at a time, each with a timeout: after a network blip, hung
  // requests must not pile up and exhaust the browser's per-host connections.
  const load = useCallback(async () => {
    // A request that somehow never settles must not block polling forever.
    if (inFlight.current && Date.now() - inFlight.current < 20000) return
    const started = Date.now()
    inFlight.current = started
    const abort = new AbortController()
    const killer = setTimeout(() => abort.abort(), 8000) // our own timeout, not just XHR's
    try {
      const { data } = await api.get('/board', { params: { dept: cfgRef.current.dept }, timeout: 8000, signal: abort.signal })
      setData(data)
      setOnline(true)
      if (lastSeen.current === null) {
        lastSeen.current = data.latest_call_id // don't replay history on boot
      } else if (data.latest_call_id < lastSeen.current) {
        // The call log was reset (ids restarted). Announce only what was just called.
        const fresh = Date.now() - 60000
        data.calls.filter((c) => new Date(c.called_at).getTime() >= fresh).sort((a, b) => a.id - b.id).forEach(announce)
        lastSeen.current = data.latest_call_id
      } else if (data.latest_call_id > lastSeen.current) {
        data.calls.filter((c) => c.id > lastSeen.current).sort((a, b) => a.id - b.id).forEach(announce)
        lastSeen.current = data.latest_call_id
      }
    } catch {
      setOnline(false)
    } finally {
      clearTimeout(killer)
      if (inFlight.current === started) inFlight.current = 0
    }
  }, [announce])

  useEffect(() => {
    document.title = 'MMG Display Board'
    const fit = () => setView({ vw: window.innerWidth, vh: window.innerHeight })
    window.addEventListener('resize', fit)
    load()
    const poll = setInterval(load, POLL_MS)
    const clock = setInterval(() => setNow(new Date()), 10000)
    return () => {
      window.removeEventListener('resize', fit)
      clearInterval(poll)
      clearInterval(clock)
      clearInterval(blinkTimer.current)
      try { speechSynthesis.cancel() } catch { /* ignore */ }
    }
  }, [load])

  // ---------- ads ----------
  // Keyed on the content, so a settings change that doesn't touch the playlist
  // (volume, departments…) doesn't restart the ads.
  const adsKey = JSON.stringify(cfg.ads)
  const ADS = useMemo(() => (cfg.ads.length ? cfg.ads : PLACEHOLDER_ADS), [adsKey])
  const adsLen = useRef(ADS.length)
  adsLen.current = ADS.length
  // A reloaded board resumes its saved spot once its playlist matches the one it was playing.
  // Until then (paired boards get their playlist from the first heartbeat) nothing is saved,
  // and after 20 s the saved spot is dropped.
  const resume = useRef(readResume()) // { key, idx, t, at } until used
  const resumeSeek = useRef(null) // { idx, t }: seek this video once it has loaded
  const resumedFor = useRef(null) // playlist just resumed: a repeat run of the effect (dev StrictMode) keeps it
  useEffect(() => {
    const id = setTimeout(() => { resume.current = null }, 20000)
    return () => clearTimeout(id)
  }, [])
  useEffect(() => {
    const r = resume.current
    if (r && r.key === adsKey && r.idx < ADS.length) {
      resume.current = null
      resumedFor.current = adsKey
      resumeSeek.current = r.t > 0 ? { idx: r.idx, t: r.t } : null
      setAdIdx(r.idx)
    } else if (resumedFor.current !== adsKey) {
      resumedFor.current = null
      setAdIdx(0)
    }
  }, [ADS])
  const adState = useRef({})
  adState.current = { idx: adIdx % ADS.length, key: adsKey }
  useEffect(() => {
    const save = () => {
      if (resume.current) return // not resumed yet: keep the saved spot
      const { idx, key } = adState.current
      const el = videos.current[idx]
      try {
        sessionStorage.setItem(RESUME_KEY, JSON.stringify({ key, idx, t: el && !el.ended ? el.currentTime : 0, at: Date.now() }))
      } catch { /* ignore */ }
    }
    const id = setInterval(save, 3000)
    window.addEventListener('pagehide', save) // the moment of the reload
    return () => { clearInterval(id); window.removeEventListener('pagehide', save) }
  }, [])
  const advanceAd = useCallback(() => setAdIdx((i) => (i + 1) % adsLen.current), [])

  // ---------- synced ads ("Play in sync" on the playlist) ----------
  // Every board on the playlist works out the same spot from the server clock:
  // spot = server time mod loop length. Nothing is counted locally, so a board that
  // boots late, reloads or stalls on a video lands back on the shared spot.
  const clockSamples = useRef([]) // [{ offset, rtt }] from recent heartbeats
  const clockOffset = () => {
    const s = clockSamples.current
    if (!s.length) return null
    return s.reduce((best, x) => (x.rtt < best.rtt ? x : best)).offset // the quickest round trip is the most exact
  }
  const syncPlan = useMemo(() => {
    if (!cfg.sync || !cfg.ads.length) return null
    const lens = ADS.map((a) => (a.type === 'video' ? a.duration : a.seconds || cfg.adSeconds) * 1000)
    if (lens.some((l) => !(l > 0))) return null
    return { lens, total: lens.reduce((a, b) => a + b, 0) }
  }, [ADS, cfg.sync, cfg.ads.length, cfg.adSeconds])
  const syncRef = useRef(null)
  syncRef.current = syncPlan
  /** Where the shared schedule is now: { idx, t (seconds into that ad), key (changes with every ad shown) }. */
  const syncAt = () => {
    const plan = syncRef.current
    const off = clockOffset()
    if (!plan || off == null) return null
    const now = Date.now() + off
    const cycle = Math.floor(now / plan.total)
    let pos = now - cycle * plan.total
    let idx = 0
    while (idx < plan.lens.length - 1 && pos >= plan.lens[idx]) { pos -= plan.lens[idx]; idx++ }
    return { idx, t: pos / 1000, left: (plan.lens[idx] - pos) / 1000, key: `${cycle}:${idx}` }
  }
  const syncSlot = useRef(null)
  // The next video starts loading (paused, hidden) a few seconds before its turn, so it
  // starts on time instead of a second or two late.
  const [preIdx, setPreIdx] = useState(null)
  // A jump into a big video takes a moment (it has to fetch that part of the file):
  // aim that far ahead, learned from the last jump.
  const seekLead = useRef(0.3)
  useEffect(() => {
    syncSlot.current = null
    setPreIdx(null)
    if (!syncPlan) return
    let lastCheck = 0
    let lastJump = 0
    let seekStart = 0
    const tick = () => {
      const at = syncAt()
      if (!at) return
      const el = videos.current[at.idx]
      const isVid = ADS[at.idx]?.type === 'video'
      const next = (at.idx + 1) % ADS.length
      const pre = at.left < 6 && next !== at.idx && ADS[next]?.type === 'video' ? next : null
      setPreIdx((p) => (p === pre ? p : pre))
      if (at.key !== syncSlot.current) {
        syncSlot.current = at.key
        setAdIdx(at.idx)
        // A video that is already loaded (a one-video playlist starting its next loop) starts now;
        // one that isn't is placed by onLoadedData.
        if (isVid && el?.getAttribute('src') && el.readyState >= 1) {
          el.playbackRate = 1
          el.currentTime = at.t
          el.play().catch(() => {})
        }
        return
      }
      if (!isVid || !el || el.seeking) return
      const now = Date.now()
      if (seekStart) { // the jump has landed: remember how long it took
        seekLead.current = Math.min(3, Math.max(0.1, (now - seekStart) / 1000 + 0.05))
        seekStart = 0
      }
      if (el.readyState < 2 || now - lastCheck < 500) return
      lastCheck = now
      // Video a little shorter than its slot (lengths are whole seconds): hold the last frame.
      if (at.t >= (el.duration || Infinity) - 0.3) { el.playbackRate = 1; return }
      const ahead = el.currentTime - at.t
      if (el.ended || (Math.abs(ahead) > 1 && now - lastJump > 4000)) {
        // Far off (stalled, or a board that just joined): jump. Not again for a few
        // seconds: a jump that lands a little off is finished by the speed change below.
        el.playbackRate = 1
        el.currentTime = Math.min(at.t + seekLead.current, (el.duration || Infinity) - 0.3)
        lastJump = seekStart = now
        if (el.paused) el.play().catch(() => {})
      } else if (Math.abs(ahead) > 0.08) {
        // A little off: play slightly faster or slower until it catches up, no visible jump.
        el.playbackRate = 1 - Math.max(-0.1, Math.min(0.1, ahead * 0.25))
      } else {
        el.playbackRate = 1
      }
    }
    tick()
    const id = setInterval(tick, 250)
    return () => {
      clearInterval(id)
      for (const el of Object.values(videos.current)) if (el) el.playbackRate = 1
    }
  }, [syncPlan, ADS])

  useEffect(() => {
    if (syncPlan) return // the shared clock moves the ads on
    const ad = ADS[adIdx % ADS.length]
    if (ADS.length < 2 && ad.type !== 'video') return
    // Videos advance when they end; the long timeout only rescues a stalled one.
    const t = setTimeout(advanceAd, ad.type === 'video' ? 15 * 60000 : (ad.seconds || cfg.adSeconds) * 1000)
    return () => clearTimeout(t)
  }, [adIdx, advanceAd, ADS, cfg.adSeconds, syncPlan])

  // Video watchdog: a first load of a big file can stall and never recover.
  // Reload only when the active video has made no loading progress for 12 s,
  // so a slow-but-working load is never interrupted; nudge a paused one to play.
  const videoActivity = useRef(0)
  useEffect(() => {
    if (ADS[adIdx % ADS.length]?.type !== 'video') return
    videoActivity.current = Date.now()
    const id = setInterval(() => {
      const el = videos.current[adIdx % ADS.length]
      if (!el || el.ended) return
      if (el.readyState < 2) {
        if (Date.now() - videoActivity.current > 12000) {
          videoActivity.current = Date.now()
          el.load()
          el.play().catch(() => {})
        }
      } else if (el.paused) el.play().catch(() => {})
    }, 3000)
    return () => clearInterval(id)
  }, [adIdx, ADS])

  // Stop videos that are no longer the current ad. Removing a <video>'s src does
  // not stop it: a video switched away from mid-play kept playing, hidden, with sound.
  useEffect(() => {
    const active = adIdx % ADS.length
    for (const [i, el] of Object.entries(videos.current)) {
      if (!el || Number(i) === active) continue
      el.muted = true
      if (!el.paused) el.pause()
      if (!el.getAttribute('src') && el.currentSrc) el.load() // src already removed → unload it
    }
  }, [adIdx, ADS])

  // Ad audio: muted until Start (browsers block sound before a click), and muted
  // for the whole announcement — unmuted again once the call queue is finished.
  useEffect(() => {
    adMuted.current = !(started && cfg.adSound) || hero !== null
    const active = adIdx % ADS.length
    for (const [i, el] of Object.entries(videos.current)) {
      if (!el) continue
      el.muted = adMuted.current || Number(i) !== active
      el.volume = cfg.adVolume
    }
  }, [started, hero, adIdx, ADS, cfg.adSound, cfg.adVolume])

  // Keep the TV from sleeping; the lock drops whenever the page is hidden, so re-take it.
  const keepAwake = () => navigator.wakeLock?.request('screen').catch(() => {})
  useEffect(() => {
    const onVisible = () => { if (startedRef.current && document.visibilityState === 'visible') keepAwake() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // ---------- config (paired boards get it from the server) ----------
  const applyConfig = useCallback((next) => {
    const deptChanged = next.dept !== cfgRef.current.dept
    cfgRef.current = next
    setCfg(next)
    if (deptChanged) {
      lastSeen.current = null // different departments: don't announce their history
      inFlight.current = 0
      load()
    }
  }, [load])

  // Chrome started with --autoplay-policy=no-user-gesture-required lets audio run
  // without a click: detect it, report it, and start sound automatically.
  const autoplay = useRef(false)
  useEffect(() => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      if (ctx.state === 'running') { audio.current = ctx; autoplay.current = true } else ctx.close()
    } catch { /* no audio */ }
  }, [])

  // ---------- heartbeat (paired boards) ----------
  const settingsVersion = useRef(null)
  const bootedAt = useRef(Date.now())
  const heroRef = useRef(null)
  heroRef.current = hero
  const dataRef = useRef(null)
  dataRef.current = data
  useEffect(() => {
    if (mode !== 'paired') return
    let stop = false
    const beat = async () => {
      const token = storedToken()
      if (!token) return setMode('pairing')
      const c = heroRef.current || dataRef.current?.calls?.[0]
      try {
        const sentAt = Date.now()
        const { data: res } = await api.post('/device/heartbeat', {
          sound_started: startedRef.current,
          chrome_flags: autoplay.current,
          current_call: c ? `${c.number} → ${whereTo(c)}` : null,
          voice_name: (() => { try { return pickVoice()?.name ?? null } catch { return null } })(),
          uptime_sec: Math.round((Date.now() - bootedAt.current) / 1000),
          board_version: BOARD_VERSION,
          ip: PC_IP,
          mac: PC_MAC,
        }, { headers: { 'X-Display-Token': token }, timeout: 8000 })
        if (stop) return
        if (res.server_time) {
          // How far this PC's clock is from the server's; the answer left the server about halfway through.
          const back = Date.now()
          clockSamples.current = [...clockSamples.current.slice(-5), { offset: res.server_time - (sentAt + back) / 2, rtt: back - sentAt }]
        }
        if (res.settings_version !== settingsVersion.current) {
          settingsVersion.current = res.settings_version
          applyConfig(serverConfig(res.settings))
        }
        for (const cmd of res.commands) {
          if (cmd === 'reload') { window.location.reload(); return }
          if (cmd === 'identify') setIdentify({ name: res.display.name, ip: res.display.ip || '', until: Date.now() + 10000 })
        }
      } catch (err) {
        if (err.response?.status === 401) { // removed in Admin → back to pairing
          try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
          if (!stop) setMode('pairing')
        }
      }
    }
    beat()
    const id = setInterval(beat, HEARTBEAT_MS)
    return () => { stop = true; clearInterval(id) }
  }, [mode, applyConfig])

  // ---------- pairing (no token yet) ----------
  const [pairing, setPairing] = useState(null) // { code, poll_token }
  useEffect(() => {
    if (mode !== 'pairing') return
    let stop = false
    let current = null
    const request = async () => {
      try {
        const { data: res } = await api.post('/device/pair', { hostname: HOST || null, ip: PC_IP, mac: PC_MAC }, { timeout: 8000 })
        current = res
        if (!stop) setPairing(res)
      } catch { /* retry on the next tick */ }
    }
    const poll = async () => {
      if (!current) return request()
      try {
        const { data: res } = await api.get(`/device/pair/${current.poll_token}`, { timeout: 8000 })
        if (res.paired && !stop) {
          try { localStorage.setItem(TOKEN_KEY, res.token) } catch { /* ignore */ }
          setPairing(null)
          setMode('paired')
        }
      } catch (err) {
        if (err.response?.status === 410) { current = null; request() } // expired → new code
      }
    }
    request()
    const id = setInterval(poll, 3000)
    return () => { stop = true; clearInterval(id) }
  }, [mode])

  // Identify overlay countdown
  const [, forceTick] = useState(0)
  useEffect(() => {
    if (!identify) return
    const id = setInterval(() => {
      if (Date.now() >= identify.until) setIdentify(null)
      else forceTick((n) => n + 1)
    }, 250)
    return () => clearInterval(id)
  }, [identify])

  // A press of "Start with sound" replays the last call as a sound check. A board that starts
  // sound by itself (launcher flags) stays quiet: it does that on every boot and reload, and the
  // last call has already been announced.
  const start = (opts) => {
    try {
      if (!audio.current || audio.current.state === 'closed') audio.current = new (window.AudioContext || window.webkitAudioContext)()
      audio.current.resume()
    } catch { /* no audio */ }
    try { speechSynthesis.getVoices() } catch { /* ignore */ }
    keepAwake()
    startedRef.current = true
    setStarted(true)
    if (!opts?.auto && data?.calls[0]) announce({ ...data.calls[0] })
  }

  useEffect(() => {
    if (data && autoplay.current && !startedRef.current) start({ auto: true })
  })

  // ---------- layout ----------
  const scale = Math.min(view.vw / W, view.vh / H)
  const logW = view.vw / scale
  const logH = view.vh / scale
  const adH = Math.round(((logW - 80) * 0.4 - 8) * 9 / 16)

  // Heights of the Next in line card (under the ads) and the left column, in board
  // pixels (offsetHeight ignores the scale transform). The Now Calling card is sized
  // to end level with Next in line, and the window tiles share what's left.
  const nextEl = useRef(null)
  const leftEl = useRef(null)
  const [box, setBox] = useState({ next: 0, left: 0 })
  const booted = data !== null
  const manyDepts = (data?.departments.length ?? 0) > 3
  useEffect(() => {
    if (!booted) return undefined
    const measure = () => {
      const next = nextEl.current?.offsetHeight || 0
      const left = leftEl.current?.offsetHeight || 0
      setBox((b) => (b.next === next && b.left === left ? b : { next, left }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    for (const el of [nextEl.current, leftEl.current]) if (el) ro.observe(el)
    return () => ro.disconnect()
  }, [booted, manyDepts, cfg.showAds])

  if (!data) {
    return <div className="board-boot">Loading display board…</div>
  }

  const depts = data.departments
  const multi = depts.length > 1
  const many = depts.length > 3
  const first = depts[0]
  const cur = hero || data.calls[0] || null
  const p = pulse
  // Boards with 1–3 departments: short Now Calling card, Next in line under the ads,
  // and the window tiles get the freed height. 4+ departments keep the compact layout.
  const side = !many
  // Only whole rows: under the ads and Next in line there's room for 3.
  const recent = data.calls.slice(0, cfg.showAds ? (side ? 3 : 6) : 12)
  // Now Calling ends level with Next in line (ads + 20px gap + Next in line).
  // Without ads there's nothing to line up with, so it stays at 330px.
  const heroH = side ? (cfg.showAds && box.next ? adH + 20 + box.next : 330) : undefined
  // Space left for the window tiles: column − Now Calling − gap − department heading − padding.
  const tileRoom = side && box.left ? box.left - heroH - 20 - (multi ? 56 : 0) - 20 : 490
  const tileCols = (d) => (multi ? 1 : Math.min(3, d.points.length) || 1)
  const maxRows = Math.max(1, ...depts.map((d) => Math.ceil(d.points.length / tileCols(d))))

  const nextCard = (
    <div ref={side ? nextEl : undefined} className={`b-next${many ? ' compact' : ''}${side ? ' side' : ''}`}>
      <div className="b-next-head">
        <span><Icon name="format_list_numbered" />Next in line</span>
        <span className="b-next-rule">Priority after every {data.ratio} regular</span>
      </div>
      {depts.map((d) => {
        const count = multi ? 4 : 12 // one board: two rows of 6
        const items = d.next.slice(0, count)
        return (
          <div className="b-next-row" key={d.code}>
            {multi && <span className="b-next-dept">{d.name}</span>}
            {items.length === 0 && <span className="b-next-empty">No one waiting</span>}
            {items.length > 0 && (
              <div className="b-next-chips" style={{ gridTemplateColumns: `repeat(${multi ? 4 : 6}, minmax(0,1fr))` }}>
                {items.map((t, i) => (
                  <div
                    key={t.number}
                    className={`b-chip${i === 0 ? ' first' : t.lane === 'priority' ? ' p' : ''}`}
                    style={{ height: many ? 32 : 38, fontSize: many ? 17 : 21 }}
                  >
                    {t.number}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )

  return (
    <div className="board-stage">
      <div
        className="board"
        style={{ width: logW, height: logH, transform: `scale(${scale})` }}
      >
        <header className="b-header">
          <div className="b-header-left">
            <img src="/logo.png" alt="Medical Mission Group Hospital logo" />
            <div className="b-hosp"><b>Medical Mission Group Hospital</b><span>Please wait for your number to be called</span></div>
            <div className="b-divider" />
            <div className="b-dept">
              <div className="b-dept-icon"><Icon name={multi ? 'apartment' : first?.icon} /></div>
              <span style={{ fontSize: multi ? 36 : 44 }}>{multi ? (many ? 'Queue Board' : depts.map((d) => d.name).join(' · ')) : first?.name}</span>
            </div>
          </div>
          <div className="b-clock">
            <b>{timeOf(now)}</b>
            <span>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span>
          </div>
        </header>

        <div className="b-body">
          <div className="b-left" ref={leftEl}>
            <div className={`b-hero-wrap${side ? ' short' : ''}`}>
              <div className="b-tab b-tab1" />
              <div className="b-tab b-tab2" />
              <div className={`b-hero${p ? ' pulse' : ''}${many ? ' compact' : ''}${side ? ' short' : ''}${side && heroH < 420 ? ' small' : ''}`} style={{ height: heroH }}>
                <div className="b-hero-num">
                  <span className="b-hero-label"><Icon name="campaign" />NOW CALLING</span>
                  <span className="b-hero-no">{cur ? cur.number : '—'}</span>
                  {cur?.lane === 'priority' && <span className="b-hero-pri">Priority · {TYPE_NAMES[cur.patient_type]}</span>}
                </div>
                <div className="b-hero-divider" />
                <div className="b-hero-where">
                  {cur ? (
                    <>
                      <span className="b-proceed">Please proceed to</span>
                      {multi && !cur.place && <span className="b-hero-deptname">{cur.department_name}</span>}
                      <ProceedChip text={whereTo(cur)} />
                    </>
                  ) : (
                    <span className="b-proceed">No numbers called yet today</span>
                  )}
                </div>
              </div>
            </div>

            {!side && nextCard}

            <div className={`b-groups${side ? ' grow' : ''}`} style={{ gridTemplateColumns: `repeat(${multi ? Math.min(depts.length, 6) : 1}, minmax(0,1fr))` }}>
              {depts.map((d) => {
                const row = depts.length <= 3
                const cols = tileCols(d)
                // Sized from the department with the most rows, so every tile on the board is the same height.
                const t = side && tileSize(depts.length, maxRows, cols, tileRoom)
                return (
                  <div className="b-group" key={d.code}>
                    {multi && (
                      <div className="b-group-head">
                        <div className="b-group-icon"><Icon name={d.icon} /></div>
                        <span style={{ fontSize: many ? 22 : 28 }}>{d.name}</span>
                      </div>
                    )}
                    <div
                      className="b-tiles"
                      style={{
                        gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`,
                        gap: many ? 6 : multi ? 12 : 16,
                        // Rows grow up to the tile height, and share the space when there are many windows.
                        gridTemplateRows: t ? `repeat(${Math.ceil(d.points.length / cols) || 1}, ${t.row}px)` : undefined,
                      }}
                    >
                      {d.points.map((pt) => {
                        const on = lit === `${d.code}-${pt.number}`
                        const closed = !pt.is_open
                        const no = closed ? '—' : pt.serving || '—'
                        const tag = on ? 'Calling' : closed ? 'Closed' : pt.serving ? 'Serving' : 'Open'
                        const size = t ? t.no : multi ? (many ? 28 : 40) : closed || !pt.serving ? 40 : d.points.length > 2 ? 64 : 76
                        return (
                          <div
                            key={pt.number}
                            className={`b-tile${on ? ' on' : ''}${closed ? ' closed' : ''}`}
                            style={{
                              borderRadius: multi ? (t ? 22 : 18) : 26,
                              padding: t ? t.pad : many ? '8px 12px' : multi ? '10px 14px' : '18px 24px',
                              flexDirection: row ? 'row' : 'column',
                              alignItems: row ? 'center' : 'stretch',
                            }}
                          >
                            <div className="b-tile-head" style={{ flexDirection: row && !t?.stack ? 'column' : 'row', alignItems: row && !t?.stack ? 'flex-start' : 'center' }}>
                              <span style={{ fontSize: t ? t.label : multi ? (many ? 15 : 18) : 24 }}>{pt.label}</span>
                              <span className="b-tag" style={{ alignSelf: row && !t?.stack ? 'flex-start' : 'center', fontSize: t ? t.tag : undefined }}>{tag}</span>
                            </div>
                            <span className="b-tile-no" style={{ fontSize: size }}>{no}</span>
                          </div>
                        )
                      })}
                      {d.points.length === 0 && <div className="b-tile closed" style={{ padding: '18px 24px', borderRadius: 26 }}><span style={{ fontSize: 20 }}>No windows set up</span></div>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="b-right">
            {cfg.showAds && (
              <div className="b-ads" style={{ height: adH }}>
                {ADS.map((a, i) => {
                  const on = i === adIdx % ADS.length
                  return (
                    <div className="b-ad" key={i} style={{ opacity: on ? 1 : 0 }}>
                      {a.type === 'image' && <img src={a.src} alt="" />}
                      {a.type === 'video' && (
                        <video
                          ref={(el) => { videos.current[i] = el }}
                          src={on || i === preIdx ? a.src : undefined}
                          autoPlay={on}
                          muted
                          playsInline
                          // A single-video playlist repeats itself; otherwise move to the next ad.
                          // Synced, the shared clock does both.
                          loop={ADS.length === 1 && !syncPlan}
                          onEnded={on && !syncPlan ? advanceAd : undefined}
                          onError={on && !syncPlan ? advanceAd : undefined}
                          onProgress={on ? () => { videoActivity.current = Date.now() } : undefined}
                          onLoadedMetadata={on ? () => { videoActivity.current = Date.now() } : undefined}
                          onLoadedData={(e) => {
                            const el = e.currentTarget
                            if (!on) { el.pause(); return } // pre-loading the next ad: wait for its turn
                            const seek = resumeSeek.current
                            const at = syncRef.current ? syncAt() : null
                            if (at) {
                              resumeSeek.current = null // synced: the shared spot, not the saved one
                              if (at.idx === i && at.t > 0.3 && at.t + seekLead.current < el.duration - 0.3) el.currentTime = at.t + seekLead.current
                            } else if (seek && seek.idx === i) {
                              resumeSeek.current = null
                              if (seek.t < el.duration - 1) el.currentTime = seek.t
                            }
                            el.muted = adMuted.current
                            el.volume = cfgRef.current.adVolume
                            el.play().catch(() => {})
                          }}
                        />
                      )}
                      {a.type === 'ph' && <div className="b-ad-ph"><Icon name={a.icon} /><span>{a.label}</span></div>}
                    </div>
                  )
                })}
                <div className="b-dots">
                  {ADS.map((_, i) => <span key={i} className={i === adIdx % ADS.length ? 'on' : ''} />)}
                </div>
              </div>
            )}
            {side && nextCard}
            <div className={`b-recent${side && cfg.showAds ? ' side' : ''}`}>
              <span className="b-recent-title">Recently called</span>
              <div className="b-recent-row th"><span>NUMBER</span><span>PROCEED TO</span><span style={{ textAlign: 'right' }}>TIME</span></div>
              <div className="b-recent-list">
                {recent.map((r, i) => (
                  <div className={`b-recent-row${i === 0 ? ' first' : ''}`} key={r.id}>
                    <span className={`b-recent-no${r.lane === 'priority' ? ' p' : ''}`}>{r.number}</span>
                    <span className="b-recent-where"><b>{r.department_name}</b>{r.place !== r.department_name && <span>{whereTo(r)}</span>}</span>
                    <span className="b-recent-time">{timeOf(new Date(r.called_at))}</span>
                  </div>
                ))}
                {recent.length === 0 && <div className="b-recent-empty">Called numbers will appear here.</div>}
              </div>
            </div>
          </div>
        </div>

        <footer className="b-footer">
          <span><Icon name="accessible" />Priority lanes for Senior Citizens and PWD · Please keep your ticket with you</span>
          <span className={`b-sound${online && !started ? ' off' : ''}`}>
            {online
              ? <><Icon name={started ? 'volume_up' : 'volume_off'} />{started ? 'Voice announcements on' : 'Sound off · press Start with sound'}</>
              : <><Icon name="wifi_off" />Reconnecting…</>}
          </span>
        </footer>

        {mode === 'pairing' && (
          <div className="b-pair-scrim">
            <div className="b-start b-pair">
              <div className="b-start-icon"><Icon name="cast" /></div>
              <span className="b-start-title">Pair this display</span>
              <span className="b-pair-code">{pairing ? `${pairing.code.slice(0, 3)}-${pairing.code.slice(3)}` : '···-···'}</span>
              <span className="b-pair-sub">Enter this code in <strong>Admin → Displays → Add display</strong></span>
              {HOST && <span className="b-pair-host"><Icon name="computer" />{HOST}</span>}
            </div>
          </div>
        )}

        {identify && (
          <div className="b-identify">
            <span className="b-id-label"><Icon name="center_focus_strong" />IDENTIFY</span>
            <span className="b-id-name">{identify.name}</span>
            {identify.ip && <span className="b-id-ip">{identify.ip}</span>}
            <div className="b-id-count">
              <span>{Math.max(1, Math.ceil((identify.until - Date.now()) / 1000))}</span>
              Back to the board in {Math.max(1, Math.ceil((identify.until - Date.now()) / 1000))} s
            </div>
          </div>
        )}

        {!started && mode !== 'pairing' && (
          <div className="b-start-scrim">
            <div className="b-start">
              <div className="b-start-icon"><Icon name="volume_up" /></div>
              <span className="b-start-title">Start display board</span>
              <span className="b-start-sub">The browser needs one click to enable the call tone and voice announcements.</span>
              <button type="button" onClick={start}><Icon name="play_arrow" />Start with sound</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
