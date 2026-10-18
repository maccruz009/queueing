import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { timeOf } from '../format'
import { Icon } from './ui'

/**
 * Staff console → Pop out: a small always-on-top window (Chrome's Document Picture-in-Picture)
 * with the actions staff repeat all day, so the console can stay minimized behind other
 * programs. Optional: it only opens from the button, and closing it changes nothing.
 *
 * Chrome offers it only on a genuinely secure page: https, or localhost. Staff PCs get
 * localhost by forwarding ports 5193/8023 to the server (install-staff-shortcut.bat as admin).
 * Chrome's --unsafely-treat-insecure-origin-as-secure is NOT enough: the button shows but
 * Chrome closes the window within milliseconds (tested 2026-10-18). Elsewhere the button
 * is hidden.
 */
export const popoutSupported = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window

const SIZE = { width: 340, height: 500 } // Chrome's own title bar takes ~55 px of the height

/** The open pop-out window (or null), shared with StaffPage's "is staff looking?" check. */
export const popout = { win: null }

/** Copies the page's styles (and fonts) into the pop-out so it looks like the console. */
function copyStyles(doc) {
  const base = doc.createElement('base')
  base.href = window.location.href // relative font/image urls resolve against the console
  doc.head.appendChild(base)
  for (const sheet of document.styleSheets) {
    try {
      const style = doc.createElement('style')
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n')
      doc.head.appendChild(style)
    } catch {
      if (sheet.href) { // a stylesheet from another origin: link it instead
        const link = doc.createElement('link')
        link.rel = 'stylesheet'
        link.href = sheet.href
        doc.head.appendChild(link)
      }
    }
  }
}

export function usePopout(title) {
  const [win, setWin] = useState(null)

  const open = useCallback(async () => {
    if (!popoutSupported() || popout.win) return
    const w = await window.documentPictureInPicture.requestWindow(SIZE)
    copyStyles(w.document)
    w.document.body.classList.add('pop-body')
    w.addEventListener('pagehide', () => { popout.win = null; setWin(null) })
    popout.win = w
    setWin(w)
  }, [])

  const close = useCallback(() => { popout.win?.close() }, [])

  useEffect(() => { if (win) win.document.title = title }, [win, title])
  useEffect(() => () => popout.win?.close(), []) // console unmounted (signed out)

  return { win, open, close }
}

/** Brings the full console to the front (from a click in the pop-out). */
export function toConsole() {
  try { window.focus() } catch { /* the pop-out stays; staff switch with the taskbar */ }
}

const TYPE_NAMES = { regular: 'Regular', senior: 'Senior', pwd: 'PWD' }
const LISTS = [['next', 'Up next'], ['skipped', 'Skipped'], ['done', 'Done']]
const pillClass = (lane) => `s-pill${lane === 'priority' ? ' p' : ''}`
const at = (iso) => (iso ? timeOf(new Date(iso)) : '')

/**
 * The pop-out's content, rendered by StaffPage into the pop-out window. `on` holds the same
 * handlers the full console uses, so everything works here without opening the console:
 * serving (Recall, Skip, Transfer, Done), Call next, and the Up next / Skipped / Done lists
 * with Call, Recall and Transfer (a wrong Done).
 */
export function MiniConsole({ win, data, elapsedLabel, timerTone, busy, newCount, toast, on }) {
  const { point, department, current, up_next: upNext, skipped, waiting } = data
  const unit = `${department.unit_label} ${point.number}`
  const next = upNext[0]
  const done = data.done || []
  const lists = { next: upNext, skipped, done }
  const locked = !!current || !point.is_open || busy // same rule as the console's Call buttons
  const [view, setView] = useState('main') // 'main' | 'next' | 'skipped' | 'done'
  const [pick, setPick] = useState(null) // Transfer: { ticket, wrongDone } while choosing a department
  const [sel, setSel] = useState(null)

  const endPick = () => { setPick(null); setSel(null) }
  // The number left meanwhile (handled in the full console or by a colleague): close the picker.
  const pickGone = pick && (pick.wrongDone ? !done.some((t) => t.id === pick.ticket.id) : current?.id !== pick.ticket.id)
  useEffect(() => { if (pickGone) endPick() }, [pickGone])

  const transfer = async () => {
    const ok = pick.wrongDone ? await on.transferDone(pick.ticket, sel) : await on.transferTo(sel)
    if (ok) endPick()
  }
  const callFromList = async (t) => { if (await on.callTicket(t)) setView('main') }
  const mins = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000))
  const meta = (t) => ({
    next: `${t.transferred_from ? `From ${t.transferred_from}` : `Issued ${at(t.issued_at)}`} · ${mins(t.issued_at)} min`,
    skipped: `Skipped ${at(t.skipped_at)}`,
    done: [`Done ${at(t.completed_at)}`, t.point_number && `${department.unit_label} ${t.point_number}${t.served_by ? ` (${t.served_by})` : ''}`].filter(Boolean).join(' · '),
  })[view]

  let body
  if (pick) {
    body = (
      <div className="pop-body-main">
        <span className="pop-label">TRANSFER {pick.ticket.number} TO</span>
        {pick.wrongDone && <span className="pop-sub">Marked Done by mistake? It keeps its number and joins the back of that queue.</span>}
        <div className="pop-pick">
          {data.transfer_departments.map((d) => (
            <button type="button" key={d.id} className={sel?.id === d.id ? 'on' : ''} onClick={() => setSel(d)}>
              <Icon name={d.icon} /><b>{d.name}</b><span>{d.waiting} waiting</span>
            </button>
          ))}
          {data.transfer_departments.length === 0 && <span className="pop-pick-none">There are no other departments to transfer to.</span>}
        </div>
        <div className="pop-row2">
          <button type="button" className="pop-act" onClick={endPick}>Cancel</button>
          <button type="button" className="pop-act go" disabled={!sel || busy} onClick={transfer}><Icon name="move_up" />Transfer</button>
        </div>
      </div>
    )
  } else if (view !== 'main') {
    const list = lists[view]
    body = (
      <div className="pop-body-main">
        <div className="pop-label-row">
          <button type="button" className="pop-back" onClick={() => setView('main')}><Icon name="arrow_back" />Back</button>
          <span className="pop-label">{LISTS.find(([k]) => k === view)[1].toUpperCase()} ({list.length})</span>
        </div>
        <div className="pop-list">
          {list.map((t, i) => (
            <div className="pop-li" key={t.id}>
              <div className="pop-li-text">
                <span className="pop-li-top">{view === 'next' && <i>{i + 1}</i>}<b>{t.number}</b><span className={pillClass(t.lane)}>{TYPE_NAMES[t.patient_type]}</span></span>
                <small>{meta(t)}</small>
              </div>
              {view === 'done'
                ? <button type="button" className="pop-li-btn" disabled={busy} onClick={() => setPick({ ticket: t, wrongDone: true })}><Icon name="move_up" />Transfer</button>
                : <button type="button" className={`pop-li-btn${view === 'skipped' ? ' recall' : ''}`} disabled={locked} onClick={() => callFromList(t)}>
                    <Icon name={view === 'skipped' ? 'replay' : 'campaign'} />{view === 'skipped' ? 'Recall' : 'Call'}
                  </button>}
            </div>
          ))}
          {list.length === 0 && <span className="pop-pick-none">{{ next: 'No patients waiting.', skipped: 'No skipped numbers.', done: `No numbers marked Done in ${department.name} today.` }[view]}</span>}
        </div>
        {view !== 'done' && current && <span className="pop-sub">Mark {current.number} Done before calling another number.</span>}
        {view !== 'done' && !point.is_open && <span className="pop-sub">Open your {department.unit_label.toLowerCase()} to call patients.</span>}
      </div>
    )
  } else if (!point.is_open) {
    body = (
      <div className="pop-body-main">
        <div className="pop-closed"><Icon name="pause_circle" />{unit} is closed. Open it to call patients.</div>
        <Counts waiting={waiting} />
        <button type="button" className="pop-big open" disabled={busy} onClick={on.toggleOpen}><Icon name="play_circle" />Open {unit}</button>
      </div>
    )
  } else if (current) {
    body = (
      <div className="pop-body-main">
        <div className="pop-label-row">
          <span className="pop-label">NOW SERVING</span>
          <span className={`pop-timer${timerTone}`}><Icon name="timer" />{elapsedLabel}</span>
        </div>
        <div className="pop-current">
          <span className="pop-no">{current.number}</span>
          <span className="pop-pills">
            <span className={pillClass(current.lane)}>{TYPE_NAMES[current.patient_type]}</span>
            <span className="s-pill muted">Called {at(current.called_at)}</span>
          </span>
        </div>
        <div className="pop-row3">
          <button type="button" className="pop-act" disabled={busy} onClick={on.recall}><Icon name="campaign" />Recall</button>
          <button type="button" className="pop-act skip" disabled={busy} onClick={on.skip}><Icon name="person_off" />Skip</button>
          <button type="button" className="pop-act" disabled={busy} onClick={() => setPick({ ticket: current, wrongDone: false })}><Icon name="move_up" />Transfer</button>
        </div>
        <button type="button" className="pop-big done" disabled={busy} onClick={on.done}><Icon name="task_alt" />Done</button>
        <div className="pop-foot">
          <span><b className="r">{waiting.regular}</b> regular · <b className="p">{waiting.priority}</b> priority waiting</span>
        </div>
      </div>
    )
  } else {
    body = (
      <div className="pop-body-main">
        <span className="pop-label">NOW SERVING</span>
        <div className="pop-ready">
          <span className="pop-ready-icon"><Icon name="record_voice_over" /></span>
          <b>Ready for the next patient</b>
          <span>{next ? `Next in line is ${next.number} (${TYPE_NAMES[next.patient_type]}).` : 'No patients waiting right now.'}</span>
        </div>
        <Counts waiting={waiting} />
        <button type="button" className="pop-big call" disabled={!next || busy} onClick={on.callNext}><Icon name="notifications_active" />Call next{next ? ` · ${next.number}` : ''}</button>
      </div>
    )
  }

  return createPortal(
    <div className="pop" onPointerDown={on.seen}>
      <div className="pop-head">
        <span className="pop-where"><Icon name={department.icon} />{department.name} · {unit}</span>
        {newCount > 0 && <span className="pop-new">{newCount} new</span>}
        <button type="button" className="pop-icon" title="Back to the full console" aria-label="Back to the full console" onClick={on.toConsole}><Icon name="open_in_new" /></button>
      </div>
      {body}
      <div className="pop-tabs">
        {LISTS.map(([k, label]) => (
          <button type="button" key={k} className={view === k && !pick ? 'on' : ''} onClick={() => { endPick(); setView(view === k ? 'main' : k) }}>
            {label} <b className={{ next: 'r', skipped: 'p', done: 'g' }[k]}>{lists[k].length}</b>
          </button>
        ))}
      </div>
      {toast && <div className={`pop-toast${toast.kind === 'error' ? ' error' : ''}`} role="status"><Icon name={toast.icon} />{toast.text}</div>}
    </div>,
    win.document.body,
  )
}

function Counts({ waiting }) {
  return (
    <div className="pop-counts">
      <div><span>Regular waiting</span><b>{waiting.regular}</b></div>
      <div className="p"><span>Priority waiting</span><b>{waiting.priority}</b></div>
    </div>
  )
}
