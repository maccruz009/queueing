import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { ErrorBox, Icon, Modal, Skeleton } from '../components/ui'
import { parseLocal, timeOf } from '../format'

const REFRESH_MS = 15000

export default function DashboardPage() {
  const navigate = useNavigate()
  const { flash } = useOutletContext()
  const [data, setData] = useState(null)
  const [moving, setMoving] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/dashboard')
      setData(data)
    } catch (err) {
      flash(errorMessage(err), 'error')
    }
  }, [flash])

  useEffect(() => {
    load()
    const id = setInterval(load, REFRESH_MS)
    return () => clearInterval(id)
  }, [load])

  if (!data) return <Skeleton variant="dashboard" label="Loading today's queues…" />

  const { kpis, hours, departments, attention } = data
  const first = parseLocal(kpis.first_issued_at)
  const cards = [
    { label: 'Tickets issued', value: kpis.issued, icon: 'confirmation_number', sub: first ? `Since ${timeOf(first)}` : 'No tickets yet today' },
    { label: 'Waiting now', value: kpis.waiting, icon: 'hourglass_top', sub: `${kpis.priority_waiting} in priority lane` },
    { label: 'Served', value: kpis.served, icon: 'task_alt', sub: 'Across all departments' },
    { label: 'Service points open', value: `${kpis.points_open}/${kpis.points_total}`, icon: 'storefront', sub: 'Windows and counters serving' },
  ]
  const max = Math.max(0, ...hours.map((h) => h.count))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="card move-strip">
        <span className="move-strip-icon"><Icon name="move_up" /></span>
        <span className="move-strip-text"><b>Number marked Done by mistake, or in the wrong department?</b><small>Put it back into a queue. The patient keeps their number and joins the back of the line.</small></span>
        <button type="button" className="btn-primary" onClick={() => setMoving(true)}><Icon name="move_up" />Move a number</button>
      </div>

      <div className="kpis">
        {cards.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="kpi-top"><span>{k.label}</span><div className="kpi-icon"><Icon name={k.icon} /></div></div>
            <span className="kpi-value">{k.value}</span>
            <span className="kpi-sub">{k.sub}</span>
          </div>
        ))}
      </div>

      <Attention items={attention} />

      <div className="dash-grid">
        <div className="card chart-card">
          <div className="chart-head"><span className="card-title">Tickets issued per hour</span><span>Today</span></div>
          <div className="bars">
            {hours.map((h) => (
              <div className="bar" key={h.hour}>
                <span>{h.count || ''}</span>
                <div className={max > 0 && h.count === max ? 'peak' : ''} style={{ height: max ? `${Math.round((h.count / max) * 82)}%` : 0 }} />
              </div>
            ))}
          </div>
          <div className="bar-labels">{hours.map((h) => <span key={h.hour}>{h.label}</span>)}</div>
        </div>

        <div className="card overview">
          <div className="overview-head"><span className="card-title">Departments overview</span><button type="button" onClick={() => navigate('/departments')}>Manage</button></div>
          <div className="overview-table">
            <div className="overview-row th"><span>DEPARTMENT</span><span>WAITING</span><span>SERVED</span><span>PRIORITY</span><span>OPEN</span></div>
            {departments.map((d) => (
              <div className="overview-row" key={d.id}>
                <span className="dept-name"><Icon name={d.icon} />{d.name}</span>
                <span style={{ fontWeight: 600 }}>{d.waiting}</span>
                <span>{d.served}</span>
                <span>{d.priority}</span>
                <span className="progress">
                  <div><div style={{ width: d.points_total ? `${(d.points_open / d.points_total) * 100}%` : 0 }} /></div>
                  <span>{d.points_open} of {d.points_total}</span>
                </span>
              </div>
            ))}
            {departments.length === 0 && <div className="empty-row">No departments yet.</div>}
          </div>
        </div>
      </div>

      {moving && (
        <MoveNumberModal
          departments={departments}
          onClose={() => setMoving(false)}
          onMoved={(t) => { setMoving(false); flash(`${t.number} moved to ${t.department.name}`); load() }}
        />
      )}
    </div>
  )
}

const STATUS = {
  done: 'Done',
  skipped: 'Skipped (no-show)',
  waiting: 'Waiting',
  serving: 'Being served',
  transferred: 'Moved',
  expired: 'Closed at midnight',
}

/** Admin fix-up: find one of today's numbers and put it at the back of a department's queue. */
function MoveNumberModal({ departments, onClose, onMoved }) {
  const [number, setNumber] = useState('')
  const [ticket, setTicket] = useState(null)
  const [sel, setSel] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const find = async (e) => {
    e.preventDefault()
    if (!number.trim()) return setError('Type a number, like R-014.')
    setBusy(true); setError(''); setTicket(null); setSel(null)
    try {
      const { data } = await api.get('/tickets/find', { params: { number } })
      setTicket(data.ticket)
      setNumber(data.ticket.number)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const move = async () => {
    setBusy(true); setError('')
    try {
      const { data } = await api.post(`/tickets/${ticket.id}/move`, { department_id: sel.id })
      onMoved(data.ticket)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  // A waiting ticket moved to its own department would only lose its place.
  const targets = ticket?.status === 'waiting' ? departments.filter((d) => d.id !== ticket.department.id) : departments
  const when = (iso) => (iso ? timeOf(new Date(iso)) : null)

  return (
    <Modal title="Move a number" subtitle="The patient keeps their number and joins the back of the selected queue." onClose={onClose}>
      <form className="move-find" onSubmit={find}>
        <input value={number} onChange={(e) => { setNumber(e.target.value); setTicket(null); setSel(null); setError('') }} placeholder="e.g. R-014" autoFocus aria-label="Ticket number" />
        <button type="submit" className="btn-cancel" disabled={busy}><Icon name="search" />Find</button>
      </form>

      {ticket && (
        <div className="move-ticket">
          <b className={ticket.lane === 'priority' ? 'p' : ''}>{ticket.number}</b>
          <span>
            <b>{STATUS[ticket.status] || ticket.status} · {ticket.department.name}</b>
            <small>
              Issued {when(ticket.issued_at)}
              {ticket.called_at && ` · called ${when(ticket.called_at)}`}
              {ticket.transferred_from && ` · from ${ticket.transferred_from}`}
              {ticket.moved_by && ` · moved by ${ticket.moved_by}`}
            </small>
          </span>
        </div>
      )}

      <ErrorBox>{error || (ticket && !ticket.movable && ticket.reason)}</ErrorBox>

      {ticket?.movable && (
        <>
          <p className="modal-text">Move {ticket.number} to:</p>
          <div className="move-list">
            {targets.map((d) => (
              <button type="button" key={d.id} className={`dept-item${sel?.id === d.id ? ' on' : ''}`} onClick={() => setSel(d)}>
                <div className="dept-item-icon"><Icon name={d.icon} /></div>
                <div className="dept-item-text"><b>{d.name}{d.id === ticket.department.id && ' (same department)'}</b><span>{d.waiting} waiting</span></div>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="modal-actions">
        <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={!ticket?.movable || !sel || busy} onClick={move}>
          {sel ? `Move to ${sel.name}` : 'Move'}
        </button>
      </div>
    </Modal>
  )
}

/** Things to act on now: devices down today, tickets serving too long, waiting with no window open. */
function Attention({ items }) {
  if (!items.length) {
    return <div className="card attn attn-clear"><Icon name="check_circle" /><b>All clear</b><span>No offline devices, long-serving tickets or departments waiting without an open window.</span></div>
  }
  return (
    <div className="card attn">
      <div className="attn-head"><Icon name="warning" /><span className="card-title">Needs attention</span><span className="attn-count">{items.length}</span></div>
      <div className="attn-list">
        {items.map((a, i) => (
          <div className={`attn-item ${a.tone}`} key={i}>
            <span className="attn-icon"><Icon name={a.icon} /></span>
            <span className="attn-text"><b>{a.text}</b>{a.sub && <small>{a.sub}</small>}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
