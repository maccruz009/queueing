import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { Icon, Segmented, Skeleton } from '../components/ui'
import { parseLocal, plural, timeOf } from '../format'
import '../reports.css'

/** Admin → Reports: a summary for a date range, and every ticket of a day. Read-only. */

const TABS = [{ value: 'summary', label: 'Summary' }, { value: 'history', label: 'Daily history' }]
const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: 'month', label: 'Month' },
  { value: 'custom', label: 'Custom' },
]
const OUTCOMES = {
  served: 'Served',
  transferred: 'Transferred',
  no_show: 'No-show',
  not_called: 'Not called',
  not_closed: 'Not marked done',
  waiting: 'Waiting',
  serving: 'Serving',
}
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'served', label: 'Served' },
  { value: 'no_show', label: 'No-show' },
  { value: 'not_called', label: 'Not called' },
  { value: 'transferred', label: 'Transferred' },
]
const TYPES = { regular: 'Regular', senior: 'Senior', pwd: 'PWD' }

/** Date → "2026-10-01" in the hospital's (this PC's) local time. */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (s, n) => { const d = new Date(`${s}T00:00`); d.setDate(d.getDate() + n); return ymd(d) }
const today = () => ymd(new Date())
const niceDate = (s, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(`${s}T00:00`).toLocaleDateString('en-US', opts)

function rangeOf(preset, custom) {
  const t = today()
  switch (preset) {
    case 'today': return [t, t]
    case 'yesterday': return [addDays(t, -1), addDays(t, -1)]
    case '7': return [addDays(t, -6), t]
    case '30': return [addDays(t, -29), t]
    case 'month': return [`${t.slice(0, 8)}01`, t]
    default: return custom
  }
}

/** 0 → "<1 min", 754 → "13 min", 4210 → "1 h 10 min", null → "—" */
function dur(sec) {
  if (sec === null || sec === undefined) return '—'
  if (sec < 60) return '<1 min'
  const m = Math.round(sec / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

const clock = (s) => (s ? timeOf(parseLocal(s)) : '—')

/** Download rows as a CSV that Excel opens (UTF-8 with BOM). Sections are separated by a blank line. */
function downloadCsv(name, sections) {
  const cell = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
  const text = sections.map((rows) => rows.map((r) => r.map(cell).join(',')).join('\r\n')).join('\r\n\r\n')
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export default function ReportsPage() {
  const { flash } = useOutletContext()
  const [tab, setTab] = useState('summary')
  const [departments, setDepartments] = useState([])
  const [dept, setDept] = useState('')
  const [preset, setPreset] = useState('7')
  const [custom, setCustom] = useState(() => [addDays(today(), -6), today()])
  const [day, setDay] = useState(today)

  useEffect(() => {
    api.get('/departments').then(({ data }) => setDepartments(data)).catch((err) => flash(errorMessage(err), 'error'))
  }, [flash])

  const openDay = (date) => { setDay(date); setTab('history'); window.scrollTo({ top: 0 }) }

  // Tabs + department lead the (sticky) toolbar of either tab.
  const lead = (
    <>
      <Segmented className="lg" options={TABS} value={tab} onChange={setTab} />
      <label className="rep-select">
        <Icon name="apartment" />
        <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
    </>
  )

  return (
    <div className="reports">
      {tab === 'summary'
        ? <Summary lead={lead} dept={dept} preset={preset} setPreset={setPreset} custom={custom} setCustom={setCustom} onDay={openDay} flash={flash} />
        : <History lead={lead} dept={dept} day={day} setDay={setDay} flash={flash} />}
    </div>
  )
}

function Summary({ lead, dept, preset, setPreset, custom, setCustom, onDay, flash }) {
  const [from, to] = rangeOf(preset, custom)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let stop = false
    setError('')
    api.get('/reports/summary', { params: { from, to, department_id: dept || undefined } })
      .then(({ data }) => !stop && setData(data))
      .catch((err) => !stop && setError(errorMessage(err)))
    return () => { stop = true }
  }, [from, to, dept])

  const single = from === to
  const short = { month: 'short', day: 'numeric' }
  const label = single ? niceDate(from) : `${niceDate(from, short)} – ${niceDate(to, short)}`
  const fullLabel = single ? niceDate(from, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : `${niceDate(from, { ...short, year: 'numeric' })} – ${niceDate(to, { ...short, year: 'numeric' })}`

  const exportCsv = () => {
    const t = data.totals
    downloadCsv(`mmg-report-${from}_${to}.csv`, [
      [['MEDQ queue report',`${from} to ${to}`], ['Tickets issued', t.issued], ['Served', t.served], ['No-shows', t.no_shows], ['Not called', t.not_called],
        ['Transferred', t.transferred], ['Average wait (min)', t.avg_wait_sec === null ? '' : Math.round(t.avg_wait_sec / 60)],
        ['Longest wait (min)', Math.round(t.max_wait_sec / 60)], ['Average service (min)', t.avg_service_sec === null ? '' : Math.round(t.avg_service_sec / 60)]],
      [['Department', 'Issued', 'Transferred in', 'Transferred out', 'Served', 'No-shows', 'Not called', 'Avg wait (min)', 'Avg service (min)'],
        ...data.by_department.map((d) => [d.name, d.issued, d.transferred_in, d.transferred_out, d.served, d.no_shows, d.not_called,
          d.avg_wait_sec === null ? '' : Math.round(d.avg_wait_sec / 60), d.avg_service_sec === null ? '' : Math.round(d.avg_service_sec / 60)])],
      [['Staff', 'Called', 'Served', 'Avg service (min)'],
        ...data.by_staff.map((s) => [s.name, s.calls, s.served, s.avg_service_sec === null ? '' : Math.round(s.avg_service_sec / 60)])],
      [['Date', 'Issued', 'Served', 'No-shows'], ...data.by_day.map((d) => [d.date, d.issued, d.served, d.no_shows])],
    ])
    flash('Report exported')
  }

  return (
    <>
      <div className="card rep-toolbar">
        {lead}
        <span className="rep-sep" />
        <Segmented options={RANGES} value={preset} onChange={setPreset} />
        {preset === 'custom' && (
          <div className="rep-dates">
            <input type="date" className="modal-input" value={custom[0]} max={today()} onChange={(e) => e.target.value && setCustom([e.target.value, custom[1]])} aria-label="From" />
            <span>to</span>
            <input type="date" className="modal-input" value={custom[1]} max={today()} onChange={(e) => e.target.value && setCustom([custom[0], e.target.value])} aria-label="To" />
          </div>
        )}
        <span className="rep-label" title={fullLabel}>{label}</span>
        <button type="button" className="btn-outline rep-export" title="Download as CSV (opens in Excel)" onClick={exportCsv} disabled={!data || !!error}><Icon name="download" />Export</button>
      </div>

      {error && <div className="card empty-row rep-error"><Icon name="error" />{error}</div>}
      {!data && !error && <Skeleton variant="report" label="Loading report…" />}
      {data && !error && <SummaryBody data={data} single={single} onDay={onDay} preset={preset} />}
    </>
  )
}

/** What the ▲▼ compares with: "yesterday", "previous 7 days", … */
function prevName(preset, from, to, until) {
  // A range ending today is compared up to the same time of day (the server cuts it at "until").
  if (from === to) return preset === 'today' ? (until ? 'this time yesterday' : 'yesterday') : 'the day before'
  if (preset === '7') return 'the previous 7 days'
  if (preset === '30') return 'the previous 30 days'
  return 'the previous period'
}

/**
 * Says what changed, in words: "▼ 18% shorter than yesterday", "▲ 12% more than the previous 7 days".
 * The arrow is the direction; the colour is good (green) or bad (red) — for waits and no-shows,
 * going down is good.
 */
function Change({ now, before, lowerIsBetter, time, vs }) {
  if (now === null || before === null || before === undefined) return null
  const show = (v) => (time ? dur(v) : v)
  if (before === 0) return now === 0 ? null : <span className="rep-chg" title={`0 ${vs === 'yesterday' ? 'yesterday' : `in ${vs}`}`}>none {vs === 'yesterday' ? 'yesterday' : `in ${vs}`}</span>
  const pct = Math.round(((now - before) / before) * 100)
  if (pct === 0) return <span className="rep-chg" title={`${show(before)} in both`}>same as {vs}</span>
  const better = lowerIsBetter ? pct < 0 : pct > 0
  const word = time ? (pct > 0 ? 'longer' : 'shorter') : (pct > 0 ? 'more' : 'fewer')
  return (
    <span className={`rep-chg ${better ? 'up' : 'down'}`} title={`${show(before)} → ${show(now)} (${better ? 'better' : 'worse'})`}>
      {pct > 0 ? '▲' : '▼'} {Math.abs(pct)}% {word} than {vs}
    </span>
  )
}

function SummaryBody({ data, single, onDay, preset }) {
  const t = data.totals
  const p = data.previous?.totals
  const vs = prevName(preset, data.from, data.to, data.previous?.until)
  const pct = (n) => (t.issued ? `${Math.round((n / t.issued) * 100)}% of issued` : '—')
  const cards = [
    { label: 'Tickets issued', value: t.issued, icon: 'confirmation_number', sub: t.transferred ? `${plural(t.transferred, 'transfer')} not counted` : 'New patients', now: t.issued, before: p?.issued },
    { label: 'Served', value: t.served, icon: 'task_alt', sub: pct(t.served), now: t.served, before: p?.served },
    { label: 'Average wait', value: dur(t.avg_wait_sec), icon: 'hourglass_top', sub: t.max_wait_sec ? `Longest ${dur(t.max_wait_sec)}` : 'From ticket to call', now: t.avg_wait_sec, before: p?.avg_wait_sec, lower: true, time: true },
    { label: 'Average service', value: dur(t.avg_service_sec), icon: 'timer', sub: 'From call to Done', now: t.avg_service_sec, before: p?.avg_service_sec, lower: true, time: true },
    { label: 'No-shows', value: t.no_shows, icon: 'person_off', sub: 'Skipped and never served', now: t.no_shows, before: p?.no_shows, lower: true },
    { label: 'Not called', value: t.not_called, icon: 'schedule', sub: 'Day ended while waiting', now: t.not_called, before: p?.not_called, lower: true },
  ]

  const hours = []
  if (data.by_hour.length) {
    const lo = Math.min(7, data.by_hour[0].hour)
    const hi = Math.max(16, data.by_hour[data.by_hour.length - 1].hour)
    const byHour = Object.fromEntries(data.by_hour.map((h) => [h.hour, h.issued]))
    for (let h = lo; h <= hi; h++) hours.push({ key: h, label: `${h % 12 || 12}${h < 12 ? 'AM' : 'PM'}`, count: byHour[h] || 0 })
  }
  const days = data.by_day.map((d) => ({ key: d.date, label: niceDate(d.date, { month: 'short', day: 'numeric' }), count: d.issued, served: d.served }))
  const every = Math.ceil(days.length / 14) // at most ~14 day labels

  return (
    <>
      <div className="kpis rep-kpis">
        {cards.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="kpi-top"><span>{k.label}</span><div className="kpi-icon"><Icon name={k.icon} /></div></div>
            <span className="kpi-value">{k.value}</span>
            <span className="kpi-sub">{k.sub}</span>
            <Change now={k.now} before={k.before} lowerIsBetter={k.lower} time={k.time} vs={vs} />
          </div>
        ))}
      </div>

      <div className="chart-grid">
        {!single && (
          <div className="card chart-card">
            <div className="chart-head"><span className="card-title">Patients per day</span><span>Click a day to see its tickets</span></div>
            <Bars items={days} every={every} onPick={onDay} title={(d) => `${d.label}: ${d.count} issued, ${d.served} served`} />
          </div>
        )}
        <div className="card chart-card">
          <div className="chart-head"><span className="card-title">Arrivals by hour</span><span>{single ? 'Tickets issued' : 'All days in the range'}</span></div>
          {hours.length ? <Bars items={hours} /> : <div className="empty-row rep-empty">No tickets in this range.</div>}
        </div>
      </div>

      <div className="card overview">
        <div className="overview-head"><span className="card-title">By department</span></div>
        <div className="overview-table">
          <div className="rep-row rep-dept th"><span>DEPARTMENT</span><span>ISSUED</span><span>SERVED</span><span>NO-SHOWS</span><span>NOT CALLED</span><span>AVG WAIT</span><span>AVG SERVICE</span></div>
          {data.by_department.map((d) => (
            <div className="rep-row rep-dept" key={d.id}>
              <span className="dept-name"><Icon name={d.icon} />{d.name}</span>
              <span>{d.issued}{d.transferred_in > 0 && <small> +{d.transferred_in} in</small>}</span>
              <span style={{ fontWeight: 700 }}>{d.served}</span>
              <span>{d.no_shows}</span>
              <span>{d.not_called}</span>
              <span>{dur(d.avg_wait_sec)}</span>
              <span>{dur(d.avg_service_sec)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card overview">
        <div className="overview-head"><span className="card-title">By staff</span><span className="rep-note">Served = tickets they called and marked Done</span></div>
        <div className="overview-table">
          <div className="rep-row rep-staff th"><span>STAFF</span><span>CALLED</span><span>SERVED</span><span>AVG SERVICE</span></div>
          {data.by_staff.map((s) => (
            <div className="rep-row rep-staff" key={s.user_id}>
              <span className="rep-who"><Icon name="person" />{s.name}</span>
              <span>{s.calls}</span>
              <span style={{ fontWeight: 700 }}>{s.served}</span>
              <span>{dur(s.avg_service_sec)}</span>
            </div>
          ))}
          {data.by_staff.length === 0 && <div className="empty-row">No calls in this range.</div>}
        </div>
      </div>
    </>
  )
}

/** The Dashboard's bar chart; the tallest bar is dark. `onPick` makes bars clickable. */
function Bars({ items, every = 1, onPick, title }) {
  const max = Math.max(0, ...items.map((i) => i.count))
  return (
    <>
      <div className={`bars${items.length > 16 ? ' dense' : ''}`}>
        {items.map((i) => {
          const body = (
            <>
              <span>{i.count || ''}</span>
              <div className={max > 0 && i.count === max ? 'peak' : ''} style={{ height: max ? `${Math.max(i.count ? 2 : 0, Math.round((i.count / max) * 82))}%` : 0 }} />
            </>
          )
          return onPick
            ? <button type="button" className="bar rep-bar-btn" key={i.key} onClick={() => onPick(i.key)} title={title?.(i)}>{body}</button>
            : <div className="bar" key={i.key}>{body}</div>
        })}
      </div>
      <div className="bar-labels">{items.map((i, n) => <span key={i.key}>{n % every === 0 ? i.label : ''}</span>)}</div>
    </>
  )
}

function History({ lead, dept, day, setDay, flash }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')

  const load = useCallback(() => {
    let stop = false
    setRows(null)
    setError('')
    api.get('/reports/tickets', { params: { date: day, department_id: dept || undefined } })
      .then(({ data }) => !stop && setRows(data.tickets))
      .catch((err) => !stop && setError(errorMessage(err)))
    return () => { stop = true }
  }, [day, dept])
  useEffect(load, [load])

  const shown = useMemo(() => (rows || []).filter((r) => (filter === 'all' || r.outcome === filter)
    && (!query.trim() || r.number.toLowerCase().includes(query.trim().toLowerCase()))), [rows, filter, query])
  const counts = useMemo(() => (rows || []).reduce((c, r) => ({ ...c, [r.outcome]: (c[r.outcome] || 0) + 1 }), {}), [rows])
  const isToday = day === today()

  const exportCsv = () => {
    downloadCsv(`mmg-tickets-${day}.csv`, [[
      ['Number', 'Type', 'Department', 'Outcome', 'Issued', 'Called', 'Done', 'Wait (min)', 'Service (min)', 'Window', 'Staff', 'Transferred from', 'Transferred to', 'Moved by'],
      ...shown.map((r) => [r.number, TYPES[r.patient_type], r.department_name, OUTCOMES[r.outcome] || r.outcome, clock(r.issued_at),
        r.called_at ? clock(r.called_at) : '', r.completed_at ? clock(r.completed_at) : '',
        r.wait_sec === null ? '' : Math.round(r.wait_sec / 60), r.service_sec === null ? '' : Math.round(r.service_sec / 60),
        r.where, r.staff, r.transferred_from, r.transferred_to, r.moved_by]),
    ]])
    flash('Tickets exported')
  }

  return (
    <>
      <div className="card rep-toolbar">
        {lead}
        <span className="rep-sep" />
        <div className="rep-day">
          <button type="button" className="icon-btn" title="Previous day" onClick={() => setDay(addDays(day, -1))}><Icon name="chevron_left" /></button>
          <input type="date" className="modal-input" value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" />
          <button type="button" className="icon-btn" title="Next day" onClick={() => setDay(addDays(day, 1))} disabled={isToday}><Icon name="chevron_right" /></button>
          <b>{isToday ? 'Today' : niceDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}</b>
        </div>
        <button type="button" className="btn-outline rep-export rep-right" title="Download as CSV (opens in Excel)" onClick={exportCsv} disabled={!shown.length}><Icon name="download" />Export</button>
      </div>
    <div className="card users rep-history">
      <div className="users-bar">
        <div className="search"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a number, e.g. R-014" /></div>
        <Segmented options={FILTERS.map((f) => ({ ...f, label: f.value === 'all' ? `All ${rows?.length ?? ''}` : `${f.label} ${counts[f.value] || 0}` }))} value={filter} onChange={setFilter} />
      </div>

      {error && <div className="empty-row rep-error"><Icon name="error" />{error}</div>}
      {!rows && !error && <Skeleton variant="rows" label="Loading tickets…" />}
      {rows && (
        <div className="u-table">
          <div className="rep-row rep-ticket th"><span>NUMBER</span><span>DEPARTMENT</span><span>ISSUED</span><span>CALLED</span><span>WAIT</span><span>SERVICE</span><span>WINDOW · STAFF</span><span>OUTCOME</span></div>
          {shown.map((r) => (
            <div className="rep-row rep-ticket" key={r.id}>
              <span className="rep-num"><b className={r.lane === 'priority' ? 'p' : ''}>{r.number}</b><small>{TYPES[r.patient_type]}</small></span>
              <span className="rep-dept-cell">{r.department_name}{r.transferred_from && <small>from {r.transferred_from}{r.moved_by && ` · moved by ${r.moved_by}`}</small>}</span>
              <span>{clock(r.issued_at)}</span>
              <span>{clock(r.called_at)}</span>
              <span>{r.wait_sec === null ? '—' : dur(r.wait_sec)}</span>
              <span>{dur(r.service_sec)}</span>
              <span className="rep-where">{r.where || '—'}{r.staff && <small>{r.staff}</small>}</span>
              <span><span className={`out-pill ${r.outcome}`}>{OUTCOMES[r.outcome] || r.outcome}</span>{r.transferred_to && <small className="rep-to">to {r.transferred_to}</small>}</span>
            </div>
          ))}
          {shown.length === 0 && <div className="empty-row">{rows.length ? 'No tickets match.' : `No tickets on ${isToday ? 'today' : niceDate(day, { month: 'long', day: 'numeric' })}.`}</div>}
        </div>
      )}
    </div>
    </>
  )
}
