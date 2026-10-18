import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { ErrorBox, Icon, Modal, Segmented, Skeleton, Switch } from '../components/ui'
import { plural } from '../format'

/** "Patients go to": numbered windows / counters / rooms, or one place with no numbers (an ER…). */
const GO_TO = [{ value: 'Window', label: 'Windows' }, { value: 'Counter', label: 'Counters' }, { value: 'Room', label: 'Rooms' }, { value: 'place', label: 'One place' }]
const goTo = (d) => (d.call_to === 'place' ? 'place' : d.unit_label)
const goToBody = (v) => (v === 'place' ? { call_to: 'place' } : { call_to: 'window', unit_label: v })
/** What the board says for this choice. */
const example = (v, name, place, no = 1) => (v === 'place' ? `"Please proceed to ${place || name || 'Emergency Room'}."` : `"Please proceed to ${name || 'Pharmacy'}, ${v} ${no}."`)

/** Ticket numbers: each letter counts on its own, or one counter for both. */
const NUMBERING = [{ value: 'per_lane', label: 'Separate' }, { value: 'shared', label: 'Shared' }]

/**
 * First 9 calls under the "N regular : 1 priority" rule. Shared numbering assumes
 * tickets were issued in this same order, so the numbers read 1, 2, 3 …
 */
function callOrder(ratio, shared) {
  const out = []
  let r = 0, p = 0, n = 0
  const no = (letter, own) => `${letter}-${String(shared ? ++n : own).padStart(3, '0')}`
  while (out.length < 9) {
    for (let i = 0; i < ratio && out.length < 9; i++) out.push({ no: no('R', ++r), p: false })
    if (out.length < 9) out.push({ no: no('P', ++p), p: true })
  }
  return out
}

export default function DepartmentsPage() {
  const { flash } = useOutletContext()
  const [depts, setDepts] = useState(null)
  const [users, setUsers] = useState([])
  const [ratio, setRatio] = useState(null)
  const [numbering, setNumbering] = useState(null)
  const [selId, setSelId] = useState(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [activeError, setActiveError] = useState(null) // { id, text }: why a department can't be switched off yet

  const load = useCallback(async () => {
    try {
      const [d, u] = await Promise.all([api.get('/departments'), api.get('/users')])
      setDepts(d.data)
      setUsers(u.data)
    } catch (err) {
      flash(errorMessage(err), 'error')
    }
  }, [flash])

  useEffect(() => {
    load()
    api.get('/settings').then(({ data }) => { setRatio(data.priority_ratio); setNumbering(data.ticket_numbering) }).catch((err) => flash(errorMessage(err), 'error'))
    const id = setInterval(load, 15000) // keeps the waiting badges and Serving lines current
    return () => clearInterval(id)
  }, [load, flash])

  // Run a mutation, then refresh from the server so every count stays true to the database.
  const run = async (request, success) => {
    try {
      const res = await request()
      if (success) flash(success)
      await load()
      return res
    } catch (err) {
      flash(errorMessage(err), 'error')
      await load()
    }
  }

  const changeRatio = async (next) => {
    const prev = ratio
    setRatio(next)
    try {
      await api.put('/settings', { priority_ratio: next })
    } catch (err) {
      setRatio(prev)
      flash(errorMessage(err), 'error')
    }
  }

  const changeNumbering = async (next) => {
    const prev = numbering
    setNumbering(next)
    try {
      await api.put('/settings', { ticket_numbering: next })
      flash(next === 'shared' ? 'Numbers now continue across R and P' : 'R and P now count separately')
    } catch (err) {
      setNumbering(prev)
      flash(errorMessage(err), 'error')
    }
  }

  const seq = useMemo(() => (ratio ? callOrder(ratio, numbering === 'shared') : []), [ratio, numbering])

  if (!depts) return <Skeleton variant="split" label="Loading departments…" />

  const sel = depts.find((d) => d.id === selId) || depts[0]
  const unit = sel?.station_label || 'Window' // what staff call their spot ("Station" at a place)
  const staffOptions = users.filter((u) => u.role === 'staff' && u.is_active)

  // Switching off is refused while patients or staff are still there; the reason stays on the card.
  const toggleActive = async (d) => {
    setActiveError(null)
    try {
      await api.patch(`/departments/${d.id}`, { is_active: !d.is_active })
      flash(d.is_active ? `${d.name} is now inactive` : `${d.name} is active again`)
    } catch (err) {
      setActiveError({ id: d.id, text: errorMessage(err) })
    }
    await load()
  }

  const patchPoint = (id, body) => {
    // Optimistic so switches and selects respond instantly.
    setDepts((ds) => ds.map((d) => ({ ...d, service_points: d.service_points.map((p) => (p.id === id ? { ...p, ...body } : p)) })))
    return run(() => api.patch(`/service-points/${id}`, body))
  }

  return (
    <div className="depts">
      <div className="rule">
        <div className="rule-top">
          <div className="rule-text">
            <b><Icon name="swap_calls" />Queue rule</b>
            <span>Applies to all departments. If one lane is empty, the other lane is called.</span>
          </div>
          <div className="rule-ctrl">
            Call 1 priority after every
            <div className="stepper">
              <button type="button" onClick={() => changeRatio(ratio - 1)} disabled={!ratio || ratio <= 1} title="Fewer"><Icon name="remove" /></button>
              <b>{ratio ?? '–'}</b>
              <button type="button" onClick={() => changeRatio(ratio + 1)} disabled={!ratio || ratio >= 9} title="More"><Icon name="add" /></button>
            </div>
            regular
          </div>
        </div>
        <div className="rule-top">
          <div className="rule-text">
            <b><Icon name="pin" />Ticket numbers</b>
            <span>
              {numbering === 'shared'
                ? 'One counter for both lanes: R-001, P-002, R-003 … No number is used twice in a day.'
                : 'Each lane counts on its own: R-001 and P-001 can both exist.'} Starts again at 001 every day.
            </span>
          </div>
          {numbering && <Segmented options={NUMBERING} value={numbering} onChange={(v) => v !== numbering && changeNumbering(v)} />}
        </div>
        <div className="seq">
          <span className="th">CALL ORDER</span>
          {seq.map((q, i) => (
            <span className="seq-item" key={q.no}>
              <span className={`seq-chip${q.p ? ' p' : ''}`}>{q.no}</span>
              {i < seq.length - 1 && <Icon name="arrow_forward" />}
            </span>
          ))}
        </div>
      </div>

      <div className="dept-list">
        <div className="dept-list-head"><b>All departments</b><button type="button" onClick={() => setAdding(true)}><Icon name="add" />Add</button></div>
        {depts.map((d) => (
          <button type="button" key={d.id} className={`dept-item${d.id === sel?.id ? ' on' : ''}${d.is_active ? '' : ' off'}`} onClick={() => setSelId(d.id)}>
            <div className="dept-item-icon"><Icon name={d.icon} /></div>
            <div className="dept-item-text"><b>{d.name}</b><span>{plural(d.points_total, d.station_label.toLowerCase())} · {d.points_open} open</span></div>
            {!d.is_active && <span className="dept-off">Inactive</span>}
            {d.waiting > 0 && (
              <span className={`dept-wait${d.points_open === 0 ? ' warn' : ''}`} title={d.points_open === 0 ? `Waiting, and no ${d.station_label.toLowerCase()} is open` : 'Waiting now'}>{d.waiting} waiting</span>
            )}
            <Icon name="chevron_right" />
          </button>
        ))}
      </div>

      {sel && (
        <div className="card dept-detail">
          <div className="detail-head">
            <div className="detail-icon"><Icon name={sel.icon} /></div>
            <div className="detail-title">
              <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {sel.name}
                <button type="button" className="icon-btn" title="Edit name and location" onClick={() => setEditing(sel)}><Icon name="edit" /></button>
              </b>
              <span>{sel.location || 'No location set'} · Code {sel.code}</span>
            </div>
            <Switch on={sel.is_active} onLabel="Active" offLabel="Inactive" onClick={() => toggleActive(sel)} />
            <button type="button" className="btn-primary btn-add" onClick={() => run(() => api.post(`/departments/${sel.id}/service-points`))}>
              <Icon name="add" />Add {unit.toLowerCase()}
            </button>
          </div>

          <ErrorBox>{activeError?.id === sel.id && activeError.text}</ErrorBox>
          {!sel.is_active && (
            <div className="dept-inactive-note">
              <Icon name="visibility_off" />
              <span>Inactive: hidden from the kiosk, TV boards, the patient flow page, staff transfers and the Dashboard. Reports keep its history. Switch it on when this department starts using the queue.</span>
            </div>
          )}

          <CallTo dept={sel} run={run} />

          <div className="stats3">
            <div className="stat"><span>Waiting</span><b>{sel.waiting}</b></div>
            <div className="stat"><span>Served today</span><b>{sel.served}</b></div>
            <div className="stat"><span>{unit}s open</span><b>{sel.points_open} of {sel.points_total}</b></div>
          </div>

          <div className="sp-table">
            <div className="sp-row th"><span>{unit.toUpperCase()}</span><span>ASSIGNED USER</span><span>STATUS</span><span /></div>
            {sel.service_points.map((p) => {
              const current = users.find((u) => u.id === p.user_id)
              const options = current && !staffOptions.includes(current) ? [current, ...staffOptions] : staffOptions
              return (
                <div className="sp-row" key={p.id}>
                  <span className="sp-name">
                    <PointNumber point={p} unit={unit} run={run} />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {unit} {p.number}
                      {p.is_open && p.serving && <span className="sp-serving">Serving {p.serving}</span>}
                    </span>
                  </span>
                  <select value={p.user_id ?? ''} disabled={!sel.is_active && !p.user_id} title={sel.is_active ? undefined : 'Switch the department on to assign staff'} onChange={(e) => patchPoint(p.id, { user_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">— Unassigned —</option>
                    {options.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}{!u.is_active ? ' (inactive)' : u.assignment ? '' : ' (available)'}
                      </option>
                    ))}
                  </select>
                  <Switch on={p.is_open} onLabel="Open" offLabel="Closed" onClick={() => patchPoint(p.id, { is_open: !p.is_open })} />
                  <button type="button" className="icon-btn danger" title="Remove" onClick={() => run(() => api.delete(`/service-points/${p.id}`))}><Icon name="delete" /></button>
                </div>
              )
            })}
            {sel.service_points.length > 0 && <small className="sp-hint">Click a number to change it, e.g. to the room's door number (Room 482).</small>}
            {sel.service_points.length === 0 && <div className="empty-row">No {unit.toLowerCase()}s yet. Add one to start serving.</div>}
          </div>
        </div>
      )}

      {adding && (
        <AddDepartmentModal
          onClose={() => setAdding(false)}
          onSaved={async (id, name) => { setAdding(false); flash(`${name} added`); await load(); setSelId(id) }}
        />
      )}
      {editing && (
        <EditDepartmentModal
          dept={editing}
          onClose={() => setEditing(null)}
          onSaved={async (name) => { setEditing(null); flash(`${name} updated`); await load() }}
        />
      )}
    </div>
  )
}

/** The number badge; click to give it the building's own number (Room 482). */
function PointNumber({ point, unit, run }) {
  const [editing, setEditing] = useState(false)
  if (!editing) {
    return <button type="button" className="sp-num" title={`Change the ${unit.toLowerCase()} number`} onClick={() => setEditing(true)}>{point.number}</button>
  }
  const save = (e) => {
    const n = Number(e.target.value)
    setEditing(false)
    if (e.target.value.trim() && n !== point.number) run(() => api.patch(`/service-points/${point.id}`, { number: n }), `Now ${unit} ${n}`)
  }
  return (
    <input className="sp-num-input" type="number" min={1} max={9999} defaultValue={point.number} autoFocus aria-label={`${unit} number`}
      onFocus={(e) => e.target.select()} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false) }} />
  )
}

/**
 * Where called patients go. With "One place" staff keep numbered stations behind the
 * scenes (so two people never call the same patient), but patients only hear the place.
 */
function CallTo({ dept, run }) {
  const value = goTo(dept)
  const save = (e) => {
    const v = e.target.value.trim()
    if (v !== (dept.call_place || '')) run(() => api.patch(`/departments/${dept.id}`, { call_place: v || null }), 'Place name saved')
  }
  return (
    <div className="callto">
      <div className="callto-top">
        <div className="rule-text">
          <b><Icon name="campaign" />Patients go to</b>
          <span>The board says {example(value, dept.name, dept.call_place, dept.service_points[0]?.number)}</span>
        </div>
        <Segmented options={GO_TO} value={value} onChange={(v) => v !== value && run(() => api.patch(`/departments/${dept.id}`, goToBody(v)))} />
      </div>
      {value === 'place' && (
        <label className="field">
          <span className="field-label">Place name <small className="callto-help">optional</small></span>
          <input key={dept.id} className="modal-input" defaultValue={dept.call_place || ''} placeholder={dept.name} maxLength={40}
            onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          <small className="callto-help">Leave empty to use the department name. Staff below each have a station so two people never call the same patient; patients don't hear the station number.</small>
        </label>
      )}
    </div>
  )
}

// Material Symbols that fit hospital departments.
const DEPT_ICONS = [
  'info', 'stethoscope', 'payments', 'radiology', 'biotech', 'medical_services', 'vaccines', 'medication',
  'local_pharmacy', 'emergency', 'cardiology', 'dentistry', 'ophthalmology', 'pediatrics', 'pregnant_woman',
  'psychology', 'orthopedics', 'bloodtype', 'monitor_heart', 'healing', 'receipt_long', 'local_hospital', 'how_to_reg',
]

function EditDepartmentModal({ dept, onClose, onSaved }) {
  const [name, setName] = useState(dept.name)
  const [location, setLocation] = useState(dept.location || '')
  const [icon, setIcon] = useState(dept.icon)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!name.trim()) return setError('Enter a department name.')
    setBusy(true)
    try {
      await api.patch(`/departments/${dept.id}`, { name: name.trim(), location: location.trim() || null, icon })
      onSaved(name.trim())
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Edit department" subtitle={`Code ${dept.code}`} onClose={onClose}>
      <label className="field">
        <span className="field-label">Department name</span>
        <input className="modal-input" value={name} onChange={(e) => { setName(e.target.value); setError('') }} autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Location</span>
        <input className="modal-input" value={location} onChange={(e) => { setLocation(e.target.value); setError('') }} placeholder="e.g. Ground Floor" />
      </label>
      <span className="modal-note"><Icon name="info" />Shown on the kiosk and printed on the patient's ticket.</span>
      <div className="field">
        <span className="field-label">Icon</span>
        <div className="icon-grid">
          {DEPT_ICONS.map((i) => (
            <button type="button" key={i} className={i === icon ? 'on' : ''} onClick={() => setIcon(i)} title={i.replace(/_/g, ' ')}><Icon name={i} /></button>
          ))}
        </div>
      </div>
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions">
        <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" onClick={save} disabled={busy}>Save</button>
      </div>
    </Modal>
  )
}

function AddDepartmentModal({ onClose, onSaved }) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [goto, setGoto] = useState('Window')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!name.trim() || !code.trim()) return setError('Enter a department name and code.')
    setBusy(true)
    try {
      const { data } = await api.post('/departments', { name, code, ...goToBody(goto) })
      onSaved(data.id, name.trim())
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Add department" onClose={onClose}>
      <label className="field">
        <span className="field-label">Department name</span>
        <input className="modal-input" value={name} onChange={(e) => { setName(e.target.value); setError('') }} placeholder="e.g. Pharmacy" autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Short code</span>
        <input className="modal-input" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setError('') }} placeholder="e.g. PHR" maxLength={4} />
      </label>
      <ErrorBox>{error}</ErrorBox>
      <div className="field">
        <span className="field-label">Patients go to</span>
        <Segmented className="lg full" options={GO_TO} value={goto} onChange={setGoto} />
        <small className="callto-help">The board will say {example(goto, name.trim())}{goto === 'place' ? ' No window numbers.' : ''}</small>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" onClick={save} disabled={busy}>Save</button>
      </div>
    </Modal>
  )
}
