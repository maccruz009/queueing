import { useCallback, useEffect, useRef, useState } from 'react'
import api, { errorMessage } from '../api'
import { useAuth } from '../auth'
import { playChime, unlockChimeOn } from '../chime'
import { MiniConsole, popout, popoutSupported, toConsole, usePopout } from '../components/StaffPopout'
import { ErrorBox, Icon, Modal, PasswordInput } from '../components/ui'
import { initials, timeOf } from '../format'
import { startTicker } from '../ticker'
import '../staff.css'

const POLL_EVERY = 4 // seconds between console refreshes (counted by the 1 s ticker)
const TITLE = 'MEDQ Staff Console'
/**
 * Staff are "away" when the console isn't the window they're looking at (minimized, behind,
 * other tab), unless they're looking at its pop-out.
 */
const away = () => (document.hidden || !document.hasFocus()) && !popout.win?.document.hasFocus()
const TYPE_NAMES = { regular: 'Regular', senior: 'Senior Citizen', pwd: 'PWD' }
const pillClass = (lane) => `s-pill${lane === 'priority' ? ' p' : ''}`
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
/** "4:05" under an hour, then "1 h 12 min". */
const serveTime = (secs) => (secs < 3600 ? mmss(secs) : `${Math.floor(secs / 3600)} h ${Math.floor((secs % 3600) / 60)} min`)

/** Serving timer turns amber, then red (same 30 min as the Dashboard's "Needs attention"). */
const SERVE_WARN_SEC = 15 * 60
const SERVE_LONG_SEC = 30 * 60

export default function StaffPage() {
  const { user, logout } = useAuth()
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('next')
  const [busy, setBusy] = useState(false)
  const [modal, setModal] = useState(null) // 'password' | 'transfer'
  const [fixDone, setFixDone] = useState(null) // Done tab → Transfer: the number marked Done by mistake
  const [toast, setToast] = useState(null)
  const [now, setNow] = useState(Date.now())
  const toastTimer = useRef()
  const pop = usePopout(data?.assigned ? `${data.department.name} · ${data.department.unit_label} ${data.point.number}` : TITLE)

  const flash = useCallback((text, icon = 'check_circle', kind = 'ok') => {
    clearTimeout(toastTimer.current)
    setToast({ text, icon, kind })
    toastTimer.current = setTimeout(() => setToast(null), 2600)
  }, [])

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/staff/console')
      setData(data)
    } catch (err) {
      if (err.response?.status !== 401) flash(errorMessage(err), 'error', 'error')
    }
  }, [flash])

  // New patients while away: the tab title blinks "● 2 new patients" (and a chime plays) until the console is looked at again.
  const seen = useRef(null) // ticket ids in the queue at the last refresh
  const unseen = useRef(0)

  // Multi-size tab icon (16–256 px) while the Staff console is open.
  useEffect(() => {
    const link = document.querySelector('link[rel="icon"]')
    if (!link) return
    const before = { href: link.getAttribute('href'), type: link.getAttribute('type'), sizes: link.getAttribute('sizes') }
    link.setAttribute('href', '/medq.ico'); link.setAttribute('type', 'image/x-icon'); link.setAttribute('sizes', '16x16 24x24 32x32 48x48 64x64 128x128 256x256')
    return () => { for (const k in before) before[k] === null ? link.removeAttribute(k) : link.setAttribute(k, before[k]) }
  }, [])

  useEffect(() => {
    document.title = TITLE
    load()
    const stop = startTicker(1000, (i) => {
      setNow(Date.now())
      if (i % POLL_EVERY === POLL_EVERY - 1) load()
      if (unseen.current && away()) {
        const n = unseen.current
        document.title = i % 2 ? TITLE : `● ${n} new patient${n === 1 ? '' : 's'}`
      } else {
        unseen.current = 0
        if (document.title !== TITLE) document.title = TITLE
      }
    })
    const back = () => { if (!away()) { unseen.current = 0; document.title = TITLE } }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      stop(); clearTimeout(toastTimer.current)
      window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back)
      document.title = TITLE
    }
  }, [load])

  // Count numbers that joined this department's queue (kiosk or transfer in) while away and Open.
  useEffect(() => {
    if (!data?.assigned) { seen.current = null; return }
    const ids = data.up_next.map((t) => t.id)
    if (seen.current && data.point.is_open && away()) {
      const fresh = ids.filter((id) => !seen.current.has(id)).length
      unseen.current += fresh
      if (fresh) playChime() // with the blinking title: one chime per refresh that brought someone new
    }
    seen.current = new Set(ids)
  }, [data])

  // A click in the console or its pop-out lets Chrome play the chime.
  useEffect(() => unlockChimeOn(), [])
  useEffect(() => (pop.win ? unlockChimeOn(pop.win.document) : undefined), [pop.win])

  // Unassigned meanwhile: nothing to pop out.
  const { close: closePop } = pop
  useEffect(() => { if (data && !data.assigned) closePop() }, [data, closePop])

  // Every action returns the refreshed console.
  const act = async (request, message, icon) => {
    if (busy) return false
    setBusy(true)
    try {
      const { data } = await request()
      setData(data)
      if (message) flash(typeof message === 'function' ? message(data) : message, icon)
      return true
    } catch (err) {
      flash(errorMessage(err), 'error', 'error')
      load()
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <div className="staff"><div className="loading">Loading your console…</div></div>

  const toggleOpen = () => {
    const open = !data.point.is_open
    const label = `${data.department.unit_label} ${data.point.number}`
    act(() => api.put('/staff/open', { is_open: open }), `${label} ${open ? 'open' : 'closed'}`, open ? 'play_circle' : 'pause_circle')
  }

  const header = (
    <StaffHeader
      user={user}
      data={data}
      busy={busy}
      onToggle={toggleOpen}
      onPopout={popoutSupported() && data.assigned ? (pop.win ? pop.close : pop.open) : null}
      popoutOpen={!!pop.win}
      onPassword={() => setModal('password')}
      onLogout={logout}
    />
  )

  if (!data.assigned) {
    return (
      <div className="staff">
        {header}
        <main className="s-main single">
          <div className="s-card s-empty">
            <div className="s-empty-icon"><Icon name="assignment_ind" /></div>
            <span className="s-empty-title">You're not assigned yet</span>
            <span className="s-empty-sub">Ask an admin to assign you to a window or counter. This page updates on its own once you are.</span>
          </div>
        </main>
        {modal === 'password' && <PasswordModal username={user.username} onClose={() => setModal(null)} onSaved={() => { setModal(null); flash('Password updated', 'lock') }} />}
        {toast && <Toast toast={toast} />}
      </div>
    )
  }

  const { point, department, current, up_next: upNext, skipped, waiting, stats } = data
  const done = data.done || []
  const unit = `${department.unit_label} ${point.number}`
  const unitWord = department.unit_label.toLowerCase()
  const next = upNext[0]
  const locked = !!current || !point.is_open || busy
  const elapsed = current ? Math.max(0, Math.floor((now - new Date(current.called_at)) / 1000)) : 0
  const list = { next: upNext, skipped, done }[tab]
  const minsSince = (iso) => Math.max(0, Math.round((now - new Date(iso)) / 60000))

  const call = (ticket) => act(
    () => api.post('/staff/call', ticket ? { ticket_id: ticket.id } : {}),
    (d) => `Calling ${d.current?.number} to ${unit}`,
    'campaign',
  )
  const recall = () => act(() => api.post('/staff/recall'), `Recalling ${current.number} to ${unit}`, 'campaign')
  const skip = () => act(() => api.post('/staff/skip'), `${current.number} moved to Skipped`, 'person_off')
  const markDone = () => act(() => api.post('/staff/done'), `${current.number} marked as done`)
  const timerTone = elapsed >= SERVE_LONG_SEC ? ' long' : elapsed >= SERVE_WARN_SEC ? ' warn' : ''

  return (
    <div className="staff">
      {header}
      <main className="s-main">
        <section className="s-left">
          {!point.is_open && <div className="s-closed"><Icon name="pause_circle" />Your {unitWord} is closed. Open it to call patients.</div>}

          <div className="s-card s-now">
            <div className="s-now-head">
              <span>NOW SERVING</span>
              {current && (
                <span className={`s-timer${timerTone}`} title="Time since this number was called">
                  <Icon name="timer" />Serving for {serveTime(elapsed)}
                </span>
              )}
            </div>

            {current ? (
              <>
                <div className="s-current">
                  <span className="s-current-no">{current.number}</span>
                  <div className="s-current-pills">
                    <span className={pillClass(current.lane)}>{TYPE_NAMES[current.patient_type]}</span>
                    <span className="s-pill muted">Called {timeOf(new Date(current.called_at))}</span>
                    {current.recall_count > 0 && <span className="s-pill muted">Recalled ×{current.recall_count}</span>}
                  </div>
                  {elapsed >= SERVE_LONG_SEC && <span className="s-long-note"><Icon name="info" />Patient already gone? Press <b>Done</b> so the queue and reports stay right.</span>}
                </div>
                <div className="s-actions">
                  <button type="button" className="s-act" disabled={busy} onClick={recall}><Icon name="campaign" />Recall</button>
                  <button type="button" className="s-act skip" disabled={busy} onClick={skip}><Icon name="person_off" />Skip</button>
                  <button type="button" className="s-act" disabled={busy} onClick={() => setModal('transfer')}><Icon name="move_up" />Transfer</button>
                </div>
                <button type="button" className="s-done" disabled={busy} onClick={markDone}><Icon name="task_alt" />Done</button>
              </>
            ) : (
              <>
                <div className="s-ready">
                  <div className="s-ready-icon"><Icon name="record_voice_over" /></div>
                  <span className="s-ready-title">Ready for the next patient</span>
                  <span className="s-ready-sub">
                    {!point.is_open ? `Open your ${unitWord} to start calling.` : next ? `Next in line is ${next.number} (${TYPE_NAMES[next.patient_type]}).` : 'No patients waiting right now.'}
                  </span>
                </div>
                <button type="button" className="s-call" disabled={!point.is_open || !next || busy} onClick={() => call()}>
                  <Icon name="notifications_active" />Call next{next ? ` · ${next.number}` : ''}
                </button>
              </>
            )}
          </div>

          <div className="s-stats">
            {[
              ['Served today', stats.served],
              ['Avg. serve time', `${Math.floor(stats.avg_serve_seconds / 60)}m ${String(stats.avg_serve_seconds % 60).padStart(2, '0')}s`],
              ['Skipped', stats.skipped],
              ['Transferred', stats.transferred],
            ].map(([label, value]) => (
              <div className="s-stat" key={label}><span>{label}</span><b>{value}</b></div>
            ))}
          </div>
        </section>

        <section className="s-queue">
          <div className="s-queue-head">
            <span>{department.name} queue</span>
            <span className="s-rule"><Icon name="swap_calls" />Rule: {data.ratio} regular : 1 priority</span>
          </div>
          <div className="s-counts">
            <div className="s-count"><span>Regular waiting</span><b>{waiting.regular}</b></div>
            <div className="s-count p"><span>Priority waiting</span><b>{waiting.priority}</b></div>
          </div>
          <div className="seg full s-tabs">
            <button type="button" className={tab === 'next' ? 'on' : ''} onClick={() => setTab('next')}>Up next ({upNext.length})</button>
            <button type="button" className={tab === 'skipped' ? 'on' : ''} onClick={() => setTab('skipped')}>Skipped ({skipped.length})</button>
            <button type="button" className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>Done ({done.length})</button>
          </div>
          <div className="s-list">
            {list.map((t, i) => {
              const first = tab === 'next' && i === 0
              const meta = tab === 'next'
                ? `${t.transferred_from ? `From ${t.transferred_from} · ` : 'Issued '}${timeOf(new Date(t.issued_at))} · waiting ${minsSince(t.issued_at)} min`
                : tab === 'done'
                  ? [`Done ${t.completed_at ? timeOf(new Date(t.completed_at)) : ''}`, t.point_number && `${department.unit_label} ${t.point_number}${t.served_by ? ` (${t.served_by})` : ''}`].filter(Boolean).join(' · ')
                  : `Skipped ${t.skipped_at ? timeOf(new Date(t.skipped_at)) : ''}`
              return (
                <div className={`s-row${first ? ' first' : ''}`} key={t.id}>
                  <span className="s-pos">{tab === 'next' ? i + 1 : ''}</span>
                  <span className="s-no">{t.number}</span>
                  <span className={pillClass(t.lane)}>{TYPE_NAMES[t.patient_type]}</span>
                  <span className="s-meta">{meta}</span>
                  {tab === 'done' ? (
                    // Fix a Done pressed instead of Transfer (works while serving someone else).
                    <button type="button" className="s-row-btn" disabled={busy} onClick={() => setFixDone(t)} title={`Marked ${t.number} Done by mistake? Transfer it to another department.`}>
                      <Icon name="move_up" />Transfer
                    </button>
                  ) : (
                    <button type="button" className={`s-row-btn${tab === 'skipped' ? ' recall' : ''}`} disabled={locked} onClick={() => call(t)}>
                      <Icon name={tab === 'skipped' ? 'replay' : 'campaign'} />{tab === 'skipped' ? 'Recall' : 'Call'}
                    </button>
                  )}
                </div>
              )
            })}
            {list.length === 0 && <div className="s-list-empty">{{ next: 'No patients waiting.', skipped: 'No skipped numbers.', done: `No numbers marked Done in ${department.name} today.` }[tab]}</div>}
          </div>
          {current && <span className="s-lock"><Icon name="info" />Mark the current patient Done before calling another number.</span>}
        </section>
      </main>

      {modal === 'password' && <PasswordModal username={user.username} onClose={() => setModal(null)} onSaved={() => { setModal(null); flash('Password updated', 'lock') }} />}
      {modal === 'transfer' && current && (
        <TransferModal
          ticket={current}
          departments={data.transfer_departments}
          busy={busy}
          onClose={() => setModal(null)}
          onConfirm={async (dept) => {
            if (await act(() => api.post('/staff/transfer', { department_id: dept.id }), `${current.number} transferred to ${dept.name}`, 'move_up')) setModal(null)
          }}
        />
      )}
      {pop.win && (
        <MiniConsole
          win={pop.win}
          data={data}
          elapsedLabel={serveTime(elapsed)}
          timerTone={timerTone}
          busy={busy}
          newCount={unseen.current}
          toast={toast}
          on={{
            callNext: () => call(), recall, skip, done: markDone, toggleOpen,
            transferTo: (dept) => act(() => api.post('/staff/transfer', { department_id: dept.id }), `${current.number} transferred to ${dept.name}`, 'move_up'),
            callTicket: (t) => call(t),
            transferDone: (t, dept) => act(() => api.post(`/staff/done/${t.id}/transfer`, { department_id: dept.id }), `${t.number} transferred to ${dept.name}`, 'move_up'),
            toConsole,
            seen: () => { unseen.current = 0 },
          }}
        />
      )}
      {fixDone && (
        <TransferModal
          ticket={fixDone}
          subtitle={`Marked Done by mistake? ${fixDone.number} keeps its number and joins the back of the selected queue.`}
          departments={data.transfer_departments}
          busy={busy}
          onClose={() => setFixDone(null)}
          onConfirm={async (dept) => {
            if (await act(() => api.post(`/staff/done/${fixDone.id}/transfer`, { department_id: dept.id }), `${fixDone.number} transferred to ${dept.name}`, 'move_up')) setFixDone(null)
          }}
        />
      )}
      {toast && <Toast toast={toast} />}
    </div>
  )
}

function StaffHeader({ user, data, busy, onToggle, onPopout, popoutOpen, onPassword, onLogout }) {
  return (
    <header className="s-header">
      <div className="brand">
        <img src="/medq-logo.png" alt="MEDQ logo" className="medq-logo" style={{ height: 38 }} />
        <div className="brand-text"><b>MEDQ</b><span>Staff Console</span></div>
      </div>
      <div className="s-header-right">
        {data.assigned && (
          <>
            <div className="s-where"><Icon name={data.department.icon} />{data.department.name} · {data.department.unit_label} {data.point.number}</div>
            <button type="button" className={`s-open${data.point.is_open ? ' on' : ''}`} onClick={onToggle} disabled={busy}>
              <span className="s-open-track"><span className="s-open-knob" /></span>{data.point.is_open ? 'Open' : 'Closed'}
            </button>
            {onPopout && (
              // Optional always-on-top mini console (StaffPopout.jsx); hidden where Chrome can't offer it.
              <button type="button" className="s-popout" onClick={onPopout} title={popoutOpen ? 'Close the pop-out window' : 'Keep a small console on top of other programs'}>
                <Icon name={popoutOpen ? 'close_fullscreen' : 'picture_in_picture_alt'} />{popoutOpen ? 'Close pop-out' : 'Pop out'}
              </button>
            )}
          </>
        )}
        <div className="s-user">
          <div className="s-user-av">{initials(user.name)}</div>
          <span>{user.name}</span>
          <button type="button" title="Change password" onClick={onPassword}><Icon name="key" /></button>
          <button type="button" title="Log out" onClick={onLogout}><Icon name="logout" /></button>
        </div>
      </div>
    </header>
  )
}

function Toast({ toast }) {
  return <div className={`toast${toast.kind === 'error' ? ' error' : ''}`} role="status"><Icon name={toast.icon} />{toast.text}</div>
}

function TransferModal({ ticket, departments, busy, onClose, onConfirm, subtitle = 'The patient keeps their number and joins the back of the selected queue.' }) {
  const [sel, setSel] = useState(null)

  return (
    <Modal title={`Transfer ${ticket.number}`} subtitle={subtitle} onClose={onClose}>
      <div className="s-transfer-list">
        {departments.map((d) => (
          <button type="button" key={d.id} className={`dept-item s-transfer${sel?.id === d.id ? ' on' : ''}`} onClick={() => setSel(d)}>
            <div className="dept-item-icon"><Icon name={d.icon} /></div>
            <div className="dept-item-text"><b>{d.name}</b><span>{d.location ? `${d.location} · ` : ''}{d.waiting} waiting</span></div>
          </button>
        ))}
        {departments.length === 0 && <p className="modal-text">There are no other departments to transfer to.</p>}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={!sel || busy} onClick={() => onConfirm(sel)}>Transfer</button>
      </div>
    </Modal>
  )
}

function PasswordModal({ username, onClose, onSaved }) {
  const [cur, setCur] = useState('')
  const [pw, setPw] = useState('')
  const [conf, setConf] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const edit = (set) => (v) => { set(v); setError('') }

  const save = async () => {
    if (!cur) return setError('Enter your current password.')
    if (pw.length < 8) return setError('New password must be at least 8 characters.')
    if (pw === cur) return setError('New password must be different from the current one.')
    if (pw !== conf) return setError('New passwords do not match.')
    setBusy(true)
    try {
      await api.put('/me/password', { current_password: cur, password: pw, password_confirmation: conf })
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Change password" subtitle={`Signed in as @${username}`} onClose={onClose}>
      <label className="field"><span className="field-label">Current password</span>
        <PasswordInput value={cur} onChange={edit(setCur)} placeholder="Enter current password" show={show} onToggle={() => setShow(!show)} autoFocus />
      </label>
      <label className="field"><span className="field-label">New password</span>
        <PasswordInput value={pw} onChange={edit(setPw)} placeholder="At least 8 characters" show={show} onToggle={() => setShow(!show)} />
      </label>
      <label className="field"><span className="field-label">Confirm new password</span>
        <PasswordInput value={conf} onChange={edit(setConf)} placeholder="Re-enter new password" show={show} onToggle={() => setShow(!show)} />
      </label>
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions">
        <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" onClick={save} disabled={busy}>Update password</button>
      </div>
    </Modal>
  )
}
