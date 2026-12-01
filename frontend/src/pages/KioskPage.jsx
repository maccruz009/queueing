import { useCallback, useEffect, useRef, useState } from 'react'
import api, { errorMessage } from '../api'
import { Icon } from '../components/ui'
import { longDate, timeOf } from '../format'
import '../kiosk.css'

/*
 * Patient self-service kiosk. Public — no login. Three modes:
 *  - Managed: paired in Admin → Kiosks (token in localStorage). Settings come from the
 *    heartbeat every 5 s; commands: reload, identify. Tickets are tagged with the kiosk.
 *  - Pairing: ?pair=1 (the launcher's first run), or the kiosk was removed in Admin.
 *  - URL (no token): as before — ?return=15 (auto-return seconds, 5–60) · ?print=1 (print
 *    each ticket; with Chrome --kiosk-printing it prints silently) · ?ahead=0 (hide "Ahead of you").
 * Always: ?host=&ip=&mac=&launcher=1 from start-kiosk.bat.
 */
const params = new URLSearchParams(window.location.search)
const HOST = params.get('host') || ''
const PC_IP = params.get('ip') || null
const PC_MAC = params.get('mac') || null
const LAUNCHER = params.get('launcher') === '1' // started by start-kiosk.bat (silent printing)
const TOKEN_KEY = 'mmg-kiosk-token'
const KIOSK_VERSION = '1.2.0' // 1.1.0: screen transition animations · 1.2.0: one-button kiosk
const HEARTBEAT_MS = 5000
// Back to the welcome screen after this long without a touch on the patient-type or
// department screen, so the next person never starts mid-way with someone else's choice.
const IDLE_MS = 45000
// Only on /kiosk (App imports every page at startup; see the same check in BoardPage).
const PAIR_REQUESTED = window.location.pathname === '/kiosk' && params.has('pair')
if (PAIR_REQUESTED) {
  try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
  params.delete('pair') // so Admin → Reload keeps the pairing
  const qs = params.toString()
  window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''))
}
const storedToken = () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }

/** URL-mode settings (plain /kiosk with no token). */
const URL_CONFIG = {
  departments: 'ALL',
  print: params.get('print') === '1',
  return_sec: Math.min(60, Math.max(5, Number(params.get('return')) || 15)),
  show_ahead: params.get('ahead') !== '0',
  one_button: false,
}
/** A managed kiosk's settings until its first heartbeat answers (same as the server's
 *  KIOSK_DEFAULTS): printing stays on even if that first heartbeat fails after a reboot. */
const MANAGED_START = { departments: 'ALL', print: true, return_sec: 15, show_ahead: true, one_button: false }
const PRINT_MS = 2200
const REFRESH_MS = 30000

const TYPES = [
  { id: 'regular', name: 'Regular', icon: 'person', desc: 'For all walk-in patients', priority: false },
  { id: 'senior', name: 'Senior Citizen', icon: 'elderly', desc: '60 years old and above · Senior Citizen ID required', priority: true },
  { id: 'pwd', name: 'PWD', icon: 'accessible', desc: 'Person with disability · PWD ID required', priority: true },
]
const STEP_LABELS = ['Patient type', 'Department', 'Ticket']
const STEP_INDEX = { type: 0, dept: 1, ticket: 2 }

export default function KioskPage() {
  const [step, setStep] = useState('welcome')
  const [type, setType] = useState(null)
  const [depts, setDepts] = useState([])
  const [ticket, setTicket] = useState(null)
  const [printed, setPrinted] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [issuing, setIssuing] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(new Date())
  const timers = useRef({})
  // A launcher kiosk without a token (removed in Admin, then rebooted; profile cleared)
  // must pair again — never fall back to URL mode, which has printing off and is invisible
  // in Admin. Only plain /kiosk (no launcher=1) keeps the old URL mode.
  const [mode, setMode] = useState(() => (storedToken() ? 'managed' : PAIR_REQUESTED || LAUNCHER ? 'pairing' : 'url'))
  const [cfg, setCfg] = useState(() => (storedToken() ? MANAGED_START : URL_CONFIG))
  const cfgRef = useRef(cfg)
  cfgRef.current = cfg
  const [identify, setIdentify] = useState(null) // { name, ip, until }
  const [pairing, setPairing] = useState(null)
  const printedIds = useRef([]) // tickets that finished printing, sent with the next heartbeat
  const printingId = useRef(null)
  const bootedAt = useRef(Date.now())
  const stepRef = useRef(step)
  stepRef.current = step
  const pendingReload = useRef(false) // Admin → Reload while a patient is mid-way: wait for the welcome screen

  const clearTimers = () => {
    clearTimeout(timers.current.print)
    clearInterval(timers.current.countdown)
    clearTimeout(timers.current.advance)
    timers.current.advance = null
  }

  // Tapping a patient type selects it and moves on (no Continue button): a short pause shows
  // the highlight first, and a second tap during that pause is ignored.
  const TYPE_ADVANCE_MS = 300
  const pickType = (id) => {
    if (timers.current.advance) return
    setType(id)
    timers.current.advance = setTimeout(() => {
      timers.current.advance = null
      setStep('dept')
    }, TYPE_ADVANCE_MS)
  }

  const reset = useCallback(() => {
    clearTimers()
    setStep('welcome')
    setType(null)
    setTicket(null)
    setPrinted(false)
    setError('')
  }, [])

  const loadDepts = useCallback(async () => {
    try {
      const { data } = await api.get('/kiosk/departments')
      setDepts(data)
    } catch { /* keep the last list; the kiosk must never dead-end */ }
  }, [])

  useEffect(() => {
    document.title = 'MMG Queue Kiosk'
    loadDepts()
    const clock = setInterval(() => setNow(new Date()), 15000)
    const refresh = setInterval(loadDepts, REFRESH_MS)
    return () => { clearInterval(clock); clearInterval(refresh); clearTimers() }
  }, [loadDepts])

  // Managed: heartbeat → settings + commands. A 401 means it was removed in Admin.
  useEffect(() => {
    if (mode !== 'managed') return undefined
    let stop = false
    let version = null
    const beat = async () => {
      const token = storedToken()
      if (!token) return setMode('pairing')
      const sending = printedIds.current.slice(0, 50)
      try {
        const { data: res } = await api.post('/device/heartbeat', {
          chrome_flags: LAUNCHER,
          uptime_sec: Math.round((Date.now() - bootedAt.current) / 1000),
          board_version: KIOSK_VERSION,
          ip: PC_IP,
          mac: PC_MAC,
          ...(sending.length ? { printed_ticket_ids: sending } : {}),
        }, { headers: { 'X-Display-Token': token }, timeout: 8000 })
        if (stop) return
        printedIds.current = printedIds.current.filter((id) => !sending.includes(id))
        if (res.settings_version !== version) {
          version = res.settings_version
          const st = res.settings
          setCfg({ departments: st.departments, print: st.print, return_sec: st.return_sec, show_ahead: st.show_ahead, one_button: !!st.one_button })
        }
        for (const cmd of res.commands) {
          if (cmd === 'reload') {
            // Never reload under a patient (it would cancel a ticket that hasn't printed yet).
            if (stepRef.current === 'welcome') { window.location.reload(); return }
            pendingReload.current = true
          }
          if (cmd === 'identify') setIdentify({ name: res.display.name, ip: res.display.ip || '', until: Date.now() + 10000 })
        }
      } catch (err) {
        if (err.response?.status === 401) {
          try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
          if (!stop) setMode('pairing')
        }
      }
    }
    beat()
    const id = setInterval(beat, HEARTBEAT_MS)
    return () => { stop = true; clearInterval(id) }
  }, [mode])

  // Pairing: show a code until an admin adds this kiosk.
  useEffect(() => {
    if (mode !== 'pairing') return undefined
    let stop = false
    let current = null
    const request = async () => {
      try {
        const { data: res } = await api.post('/device/pair', { kind: 'kiosk', hostname: HOST || null, ip: PC_IP, mac: PC_MAC }, { timeout: 8000 })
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
          setMode('managed')
        }
      } catch (err) {
        if (err.response?.status === 410) { current = null; request() } // expired → new code
      }
    }
    request()
    const id = setInterval(poll, 3000)
    return () => { stop = true; clearInterval(id) }
  }, [mode])

  // A Reload that arrived mid-way runs once the kiosk is back on the welcome screen.
  useEffect(() => {
    if (step === 'welcome' && pendingReload.current) window.location.reload()
  }, [step])

  // Inactivity: a patient who walks away on the type or department screen.
  useEffect(() => {
    if (step !== 'type' && step !== 'dept') return undefined
    let last = Date.now()
    const touched = () => { last = Date.now() }
    const events = ['pointerdown', 'touchstart', 'keydown']
    events.forEach((e) => window.addEventListener(e, touched, true))
    const id = setInterval(() => { if (Date.now() - last > IDLE_MS) reset() }, 1000)
    return () => { clearInterval(id); events.forEach((e) => window.removeEventListener(e, touched, true)) }
  }, [step, reset])

  // Identify overlay countdown
  const [, forceTick] = useState(0)
  useEffect(() => {
    if (!identify) return undefined
    const id = setInterval(() => (Date.now() >= identify.until ? setIdentify(null) : forceTick((n) => n + 1)), 250)
    return () => clearInterval(id)
  }, [identify])

  // Report prints: "afterprint" fires once the (silent) print job is handed to the printer.
  useEffect(() => {
    const done = () => {
      if (printingId.current) printedIds.current.push(printingId.current)
      printingId.current = null
    }
    window.addEventListener('afterprint', done)
    return () => window.removeEventListener('afterprint', done)
  }, [])

  // Slide the ticket out, then count down back to the welcome screen.
  const print = useCallback((ticketId) => {
    clearTimers()
    setPrinted(false)
    timers.current.print = setTimeout(() => {
      setPrinted(true)
      setCountdown(cfgRef.current.return_sec)
      if (cfgRef.current.print) {
        printingId.current = ticketId
        setTimeout(() => window.print(), 50)
      }
      timers.current.countdown = setInterval(() => setCountdown((c) => c - 1), 1000)
    }, PRINT_MS)
  }, [])

  useEffect(() => {
    if (printed && countdown <= 0) reset()
  }, [printed, countdown, reset])

  const issue = async (dept, patientType = type) => {
    if (issuing) return
    setIssuing(true)
    setError('')
    try {
      // A managed kiosk sends its token, so the ticket is tagged and its departments are enforced.
      const token = mode === 'managed' ? storedToken() : null
      const { data } = await api.post('/kiosk/tickets', { department_id: dept.id, patient_type: patientType },
        token ? { headers: { 'X-Display-Token': token } } : undefined)
      setTicket(data)
      setStep('ticket')
      requestAnimationFrame(() => print(data.id))
      loadDepts()
    } catch (err) {
      setError(errorMessage(err, 'We could not print your ticket. Please try again or ask at the Information Desk.'))
      loadDepts()
    } finally {
      setIssuing(false)
    }
  }

  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const selType = TYPES.find((t) => t.id === type)
  const offered = cfg.departments === 'ALL' ? depts : depts.filter((d) => cfg.departments.includes(d.code))
  const ticketType = ticket && TYPES.find((t) => t.id === ticket.patient_type)
  const idx = STEP_INDEX[step] ?? -1
  const issued = ticket && new Date(ticket.issued_at)
  // While the ticket slides out and prints, leaving would cancel the print: the number would
  // be in the queue but the patient would have no paper. Home/logo wait until it has printed.
  const printingNow = step === 'ticket' && !printed
  const goHome = () => { if (!printingNow) reset() }
  // One-button kiosk: a single "Get your number" button for its one department, Regular only.
  const single = cfg.one_button ? offered[0] : null

  return (
    <div className={`kiosk${step === 'welcome' ? ' welcome' : ''}${cfg.one_button ? ' one-btn' : ''}`}>
      <header className="k-header" data-noprint="">
        <button type="button" className="k-brand" onClick={goHome}>
          <img src="/logo.png" alt="Medical Mission Group Hospital logo" />
          <div><b>Medical Mission Group Hospital</b><span>Outpatient Queueing</span></div>
        </button>
        <div className="k-pills">
          <div className="k-pill"><Icon name="calendar_today" />{longDate(now)}</div>
          <div className="k-pill"><Icon name="schedule" />{timeOf(now)}</div>
        </div>
      </header>

      <main className="k-main">
        {step === 'welcome' && cfg.one_button && (
          <div className="k-welcome k-one">
            {single ? (
              <>
                <div className="k-one-text">
                  <h1>{single.name}</h1>
                  <p>{greeting}! Tap the button to get your queue number.</p>
                </div>
                {error && <div className="k-error" role="alert"><Icon name="error" />{error}</div>}
                <button type="button" className="k-cta k-one-btn" onClick={() => issue(single, 'regular')} disabled={issuing}>
                  <Icon name="confirmation_number" />{issuing ? 'Please wait…' : 'Get your number'}
                </button>
              </>
            ) : (
              <div className="k-one-text">
                <h1>Sorry</h1>
                <p>Queue numbers are not available here right now. Please ask at the Information Desk.</p>
              </div>
            )}
          </div>
        )}

        {step === 'welcome' && !cfg.one_button && (
          <div className="k-welcome">
            <div className="k-hero">
              <span>{greeting},</span>
              <h1>Welcome! Let's get you in line.</h1>
              <p>Get your queue number in under a minute. Senior Citizens and PWD are served in a separate priority lane.</p>
            </div>
            <div className="k-tabbed">
              <div className="k-steps-card">
                <span className="k-steps-title">Get your queue number in 3 steps</span>
                <div className="k-step-rows">
                  {[['badge', 'Select your patient type'], ['apartment', 'Choose a department'], ['receipt_long', 'Print and take your ticket']].map(([icon, text], i) => (
                    <div className="k-step-row" key={icon}>
                      <div className="k-circle"><Icon name={icon} /></div>
                      <div><span>STEP {i + 1}</span><b>{text}</b></div>
                    </div>
                  ))}
                </div>
                <button type="button" className="k-cta k-start" onClick={() => setStep('type')}>Get a queue number<Icon name="arrow_forward" /></button>
              </div>
            </div>
          </div>
        )}

        {/* One-button kiosk: no Back/Home bar — the ticket screen has Done (and returns by itself). */}
        {step !== 'welcome' && !cfg.one_button && (
          <div className="k-flow-bar" data-noprint="">
            <button type="button" className="k-back" disabled={printingNow} onClick={step === 'dept' ? () => { setError(''); setStep('type') } : goHome}>
              <Icon name="arrow_back" />{step === 'ticket' ? 'Home' : 'Back'}
            </button>
            {!cfg.one_button && <div className="k-stepper">
              {STEP_LABELS.map((label, i) => {
                const state = i < idx ? 'done' : i === idx ? 'cur' : ''
                return (
                  <div className="k-stepper-item" key={label}>
                    <div className={`k-stepper-pill ${state}`}><span>{state === 'done' ? '✓' : i + 1}</span>{label}</div>
                    {i < 2 && <div className="k-stepper-sep" />}
                  </div>
                )
              })}
            </div>}
          </div>
        )}

        {step === 'type' && (
          <div className="k-screen">
            <div className="k-screen-head">
              <h1>Select your patient type</h1>
              <span>Priority patients may be asked to present a valid ID.</span>
            </div>
            <div className="k-panel">
              <div className="k-types">
                {TYPES.map((t, i) => (
                  <button type="button" key={t.id} className={`k-type${type === t.id ? ' on' : ''}`} style={{ '--i': i }} onClick={() => pickType(t.id)} aria-pressed={type === t.id}>
                    <div className="k-type-top">
                      <div className="k-type-icon"><Icon name={t.icon} /></div>
                      <div className="k-radio"><Icon name={type === t.id ? 'check' : ''} /></div>
                    </div>
                    <div style={{ flex: 1 }} />
                    <div className="k-type-text">
                      <div><b>{t.name}</b>{t.priority && <span className="k-priority">PRIORITY</span>}</div>
                      <span>{t.desc}</span>
                    </div>
                  </button>
                ))}
              </div>
              <div className="k-type-foot">
                <div className="k-note"><Icon name="info" />Tap your patient type. You'll choose your department next.</div>
              </div>
            </div>
          </div>
        )}

        {step === 'dept' && (
          <div className="k-screen">
            <div className="k-screen-head">
              <h1>Which department are you visiting?</h1>
              <div className="k-sub-row">
                <span>Select a department to get your queue number.</span>
                <div className="k-type-chip"><Icon name={selType?.icon} />{selType?.name}<button type="button" onClick={() => setStep('type')}>Change</button></div>
              </div>
            </div>
            <div className="k-panel">
              {error && <div className="k-error" role="alert"><Icon name="error" />{error}</div>}
              <div className="k-depts">
                {offered.map((d, i) => (
                  <button type="button" key={d.id} className="k-dept" style={{ '--i': i }} onClick={() => issue(d)} disabled={issuing}>
                    <div className="k-dept-top">
                      <div className="k-circle lg"><Icon name={d.icon} /></div>
                      <Icon name="arrow_outward" className="k-dept-arrow" />
                    </div>
                    <div className="k-dept-text"><b>{d.name}</b><span>{d.location || ' '}</span></div>
                    <div className="k-waiting"><Icon name="group" />{d.waiting} waiting</div>
                  </button>
                ))}
                {offered.length === 0 && <div className="k-note" style={{ gridColumn: '1 / -1', justifyContent: 'center' }}>No departments are available right now.</div>}
              </div>
              <div className="k-note center"><Icon name="help" />Not sure where to go? Ask at the Information Desk.</div>
            </div>
          </div>
        )}

        {step === 'ticket' && ticket && (
          <div className="k-ticket-screen">
            <div className="k-status" data-noprint="">
              <Icon name={printed ? 'check_circle' : 'print'} className="k-status-icon" />
              <h1>{printed ? 'Please take your ticket' : 'Printing your ticket…'}</h1>
              <span>{printed ? 'Your queue number is ready.' : 'This will only take a moment.'}</span>
              {printed && (
                <div className="k-instructions">
                  <div className="k-proceed"><Icon name="campaign" /><span>Proceed to <strong>{ticket.department.name}{ticket.department.location ? `, ${ticket.department.location}` : ''}</strong> and wait for your number on the display screen.</span></div>
                  <div className="k-actions">
                    <button type="button" className="k-reprint" onClick={() => print(ticket.id)}><Icon name="print" />Reprint</button>
                    <button type="button" className="k-done" onClick={reset}>Done</button>
                  </div>
                  <span className="k-countdown">Returning to home screen in {Math.max(countdown, 0)}s</span>
                </div>
              )}
            </div>
            <div className="k-printer">
              <div className="k-slot" data-noprint="" />
              <div className="k-paper-window">
                <div className="k-paper" data-print-ticket="" style={{ transform: `translateY(${printed ? '0%' : '-100%'})` }}>
                  <div className="k-ticket">
                    <div className="k-ticket-brand"><img src="/logo.png" alt="" /><span>Medical Mission Group Hospital</span></div>
                    <span className="k-ticket-label">YOUR QUEUE NUMBER</span>
                    <span className="k-ticket-no">{ticket.number}</span>
                    <div className="k-ticket-chips">
                      <span className="k-chip">{ticketType?.name}</span>
                      {ticket.lane === 'priority' && <span className="k-chip p">Priority lane</span>}
                    </div>
                    <div className="k-dash" />
                    <div className="k-ticket-grid">
                      <div><span>Department</span><b>{ticket.department.name}</b></div>
                      {/* Location and "Ahead of you" are on screen only, not on the printed ticket. */}
                      <div data-noprint=""><span>Location</span><b>{ticket.department.location || '—'}</b></div>
                      <div><span>Issued</span><b>{issued.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, {timeOf(issued)}</b></div>
                      {cfg.show_ahead && <div data-noprint=""><span>Ahead of you</span><b>{ticket.ahead} {ticket.ahead === 1 ? 'patient' : 'patients'}</b></div>}
                    </div>
                    <span className="k-ticket-foot">Please keep this ticket until your number is called.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="k-footer" data-noprint=""><Icon name="accessible" />{cfg.one_button ? 'Senior Citizens and PWD: please get a priority number at the main kiosk' : 'Priority lanes for Senior Citizens and PWD'}</footer>

      {/* A patient on the ticket screen finishes first; pairing shows once it returns to the start. */}
      {mode === 'pairing' && step !== 'ticket' && (
        <div className="k-pair-scrim" data-noprint="">
          <div className="k-pair">
            <div className="k-pair-icon"><Icon name="point_of_sale" /></div>
            <b>Pair this kiosk</b>
            <span className="k-pair-code">{pairing ? `${pairing.code.slice(0, 3)}-${pairing.code.slice(3)}` : '···-···'}</span>
            <span className="k-pair-sub">Enter this code in <strong>Admin → Kiosks → Add kiosk</strong></span>
            {HOST && <span className="k-pair-host"><Icon name="computer" />{HOST}</span>}
          </div>
        </div>
      )}
      {identify && (
        <div className="k-identify" data-noprint="">
          <span className="k-id-label"><Icon name="center_focus_strong" />IDENTIFY</span>
          <span className="k-id-name">{identify.name}</span>
          {identify.ip && <span className="k-id-ip">{identify.ip}</span>}
          <span className="k-id-count">Back to the kiosk in {Math.max(1, Math.ceil((identify.until - Date.now()) / 1000))} s</span>
        </div>
      )}
    </div>
  )
}
