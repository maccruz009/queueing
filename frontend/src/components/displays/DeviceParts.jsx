import { useEffect, useState } from 'react'
import api, { errorMessage } from '../../api'
import { Icon, Skeleton } from '../ui'
import { LIVE, MESH_URL, TIME_OK, WEEKDAYS, clock, dayRanges, ipOk, macOk, relTime, urlOk } from './util'

/** Drawer pieces shared by TV displays and kiosks (both are rows in /api/displays). */

const TONES = { good: ['#E4F6EC', '#137A48'], bad: ['#EEF2F7', '#4A5A72'], warn: ['#FFF1D6', '#8A5A00'], info: ['#EAF1FC', '#1E63D6'] }
const EVENT_ICONS = { shutdown: 'bedtime', wake_skipped: 'alarm_on', online: 'wifi', offline: 'cloud_off', sound: 'volume_up', sound_off: 'volume_off', woken: 'power_settings_new', reloaded: 'refresh', settings: 'tune', paired: 'link', added: 'add', wake_failed: 'error' }

export function Toggle({ on, title, sub, onClick }) {
  return (
    <button type="button" className="dr-toggle" onClick={onClick}>
      <span><b>{title}</b><small>{sub}</small></span>
      <span className={`switch${on ? ' on' : ''}`}><span className="switch-track"><span className="switch-knob" /></span></span>
    </button>
  )
}

export function PairAgain({ device, noun, onPaired }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    const raw = code.replace(/[^A-Z0-9]/gi, '').toUpperCase()
    if (raw.length !== 6) return setError(`Enter the 6-character code shown on the ${noun}.`)
    setBusy(true)
    try {
      const { data } = await api.post(`/displays/${device.id}/pair`, { code: raw })
      setCode('')
      onPaired(data)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="repair">
      <div className="repair-text">
        <b><Icon name="cast" />Pair again</b>
        <small>If this {noun} shows a pairing code (its browser data was cleared or the PC was replaced), enter the code here. Settings and activity are kept.</small>
      </div>
      <div className="repair-row">
        <input className="modal-input" value={code} placeholder="K7Q-4MD" onKeyDown={(e) => e.key === 'Enter' && go()}
          onChange={(e) => { const r = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); setCode(r.length > 3 ? `${r.slice(0, 3)}-${r.slice(3)}` : r); setError('') }} />
        <button type="button" className="btn-outline" onClick={go} disabled={busy}>Pair</button>
      </div>
      {error && <small className="dr-err">{error}</small>}
    </div>
  )
}

/**
 * A switch with a time and day chips, for Auto wake (`auto_wake*`) and Auto shutdown
 * (`auto_shutdown*`): `field` is the prefix, `note` is shown under the days.
 */
function PowerSchedule({ draft, set, field, title, sub, idle, defaultTime, note }) {
  const [timeKey, daysKey] = [`${field}_time`, `${field}_days`]
  const on = !!draft[field]
  const days = draft[daysKey] || []
  const timeOk = TIME_OK.test(draft[timeKey] || '')
  const toggle = () => set(on ? { [field]: false } : { [field]: true, [timeKey]: draft[timeKey] || defaultTime, [daysKey]: days.length ? days : [1, 2, 3, 4, 5, 6] })
  const flip = (n) => set({ [daysKey]: days.includes(n) ? days.filter((x) => x !== n) : [...days, n].sort((a, b) => a - b) })
  return (
    <div className="aw">
      <Toggle on={on} title={title} onClick={toggle} sub={on && timeOk && days.length ? sub(`${clock(draft[timeKey])}, ${dayRanges(days)}`) : idle} />
      {on && (
        <div className="aw-body">
          <label className="field"><span className="field-label">Time</span>
            <input type="time" className={`modal-input aw-time${timeOk ? '' : ' bad'}`} value={draft[timeKey] || ''} onChange={(e) => set({ [timeKey]: e.target.value })} /></label>
          <div className="field"><span className="field-label">Days</span>
            <div className="dchips">
              {WEEKDAYS.map((label, i) => (
                <button type="button" key={label} className={`dchip${days.includes(i + 1) ? ' on' : ''}`} onClick={() => flip(i + 1)}>{label}</button>
              ))}
            </div>
            {!days.length && <small className="dr-err">Choose at least one day.</small>}
          </div>
          {note}
        </div>
      )}
    </div>
  )
}

/** Scheduled Wake-on-LAN: the server sends Wake at this time on these days (skipped if already on). */
export function AutoWake({ draft, set, noun }) {
  return (
    <PowerSchedule draft={draft} set={set} field="auto_wake" title="Auto wake" defaultTime="05:30"
      sub={(when) => `Turns this ${noun} on at ${when}`} idle={`Turn this ${noun} on automatically on a schedule`}
      note={draft.mac
        ? <small className="dr-help">Sent by the server, so the server PC must be on. Skipped if the {noun} is already on.</small>
        : <small className="dr-err">Add the MAC address above: Auto wake uses Wake-on-LAN.</small>} />
  )
}

/**
 * Scheduled shutdown: the PC's power helper (started by the launcher) asks the server every
 * minute and shuts Windows down after a 2-minute warning, even with patients waiting.
 */
export function AutoShutdown({ draft, set, noun, device }) {
  const launcher = noun === 'TV' ? 'start-board.bat' : 'start-kiosk.bat'
  let note
  if (!draft.mac) note = <small className="dr-err">Add the MAC address above: the {noun}'s helper is found by it.</small>
  else if (device.power_helper_running) note = <small className="dr-help">Helper running on this PC (last check {relTime(device.power_helper_seen_at)}). Windows shows a 2-minute warning, then shuts down, even with patients waiting.</small>
  else if (LIVE.includes(device.status)) note = <small className="dr-err">Helper not running on this PC: copy the new {launcher} to it, then restart the PC (or run the file).</small>
  else note = <small className="dr-help">Whether the helper is running shows once the {noun} is on. It needs the new {launcher} on the PC.</small>
  return (
    <PowerSchedule draft={draft} set={set} field="auto_shutdown" title="Auto shutdown" defaultTime="18:00"
      sub={(when) => `Shuts this ${noun} down at ${when}`} idle={`Shut this ${noun} down automatically on a schedule`} note={note} />
  )
}

/** The "PC & remote" tab: address fields, MeshCentral link, status, Pair again, setup checklist. */
export function PcTab({ draft, set, device, noun, versionLabel, flagsMissing, checklist, ckOpen, setCkOpen, onPaired }) {
  const ipBad = !!draft.ip && !ipOk(draft.ip)
  const macBad = !!draft.mac && !macOk(draft.mac)
  const meshBad = !!draft.mesh_url && !urlOk(draft.mesh_url)
  const ckDone = checklist.filter(([k]) => draft.checklist[k]).length
  const live = LIVE.includes(device.status)
  return (
    <>
      <div className="dr-grid">
        <label className="field"><span className="field-label">Hostname</span>
          <input className="modal-input" value={draft.hostname || ''} onChange={(e) => set({ hostname: e.target.value })} placeholder={noun === 'TV' ? 'e.g. MMG-TV-OPD' : 'e.g. MMG-KIOSK-1'} /></label>
        <label className="field"><span className="field-label">IP address</span>
          <input className={`modal-input${ipBad ? ' bad' : ''}`} value={draft.ip || ''} onChange={(e) => set({ ip: e.target.value })} placeholder="e.g. 192.168.30.61" />
          {ipBad && <small className="dr-err">Enter a valid IPv4 address.</small>}</label>
      </div>
      <label className="field"><span className="field-label">MAC address</span>
        <input className={`modal-input${macBad ? ' bad' : ''}`} value={draft.mac || ''} onChange={(e) => set({ mac: e.target.value })} placeholder="3C:7C:3F:12:AB:9E" />
        <small className={macBad ? 'dr-err' : 'dr-help'}>
          {macBad ? 'Use six pairs of 0–9 / A–F separated by colons, e.g. 3C:7C:3F:12:AB:9E' : draft.mac ? 'Used by Wake. Format: 3C:7C:3F:12:AB:9E' : 'Needed for Wake. Format: 3C:7C:3F:12:AB:9E'}
        </small></label>
      <label className="field"><span className="field-label">MeshCentral device link</span>
        <input className={`modal-input${meshBad ? ' bad' : ''}`} value={draft.mesh_url || ''} onChange={(e) => set({ mesh_url: e.target.value })} placeholder={`${MESH_URL}/?gotonode=…&viewmode=11`} />
        <small className="dr-help">Used by Remote, Restart and Shut down. In <a href={MESH_URL} target="_blank" rel="noopener noreferrer">MeshCentral</a>, open this PC, click its Desktop tab and copy the address bar here. Remote shows the same screen without logging the {noun} out.</small></label>
      <AutoWake draft={draft} set={set} noun={noun} />
      <AutoShutdown draft={draft} set={set} noun={noun} device={device} />
      <div className="dr-ro">
        <div><span>Last seen</span><b style={{ color: live ? '#137A48' : '#4A5A72' }}><Icon name={live ? 'wifi' : 'wifi_off'} />{relTime(device.last_seen_at)}</b></div>
        <div><span>{versionLabel}</span><b><Icon name="deployed_code" />{device.board_version || '—'}</b></div>
        <div><span>Chrome launched with required flags</span>
          <b style={{ color: device.chrome_flags ? '#137A48' : '#A12626' }}><Icon name={device.chrome_flags ? 'check_circle' : 'cancel'} />{device.last_seen_at ? (device.chrome_flags ? 'Yes' : flagsMissing) : '—'}</b></div>
      </div>
      <PairAgain device={device} noun={noun} onPaired={onPaired} />
      <div className="ck">
        <button type="button" className="ck-head" onClick={() => setCkOpen(!ckOpen)}>
          <Icon name="checklist" /><b>Setup checklist</b>
          <span className={`ck-count${ckDone === checklist.length ? ' done' : ''}`}>{ckDone} of {checklist.length}</span>
          <Icon name={ckOpen ? 'expand_less' : 'expand_more'} />
        </button>
        {ckOpen && (
          <div className="ck-items">
            {checklist.map(([k, label]) => (
              <button type="button" key={k} className={`ck-item${draft.checklist[k] ? ' on' : ''}`} onClick={() => set({ checklist: { ...draft.checklist, [k]: !draft.checklist[k] } })}>
                <span className="ck-box"><Icon name={draft.checklist[k] ? 'check' : ''} /></span>{label}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

export function ActivityList({ deviceId }) {
  const [events, setEvents] = useState(null)
  useEffect(() => {
    api.get(`/displays/${deviceId}/events`).then(({ data }) => setEvents(data)).catch(() => setEvents([]))
  }, [deviceId])
  return (
    <div className="tl">
      {events === null && <Skeleton variant="rows" label="Loading activity…" />}
      {events?.length === 0 && <div className="empty-row" style={{ borderTop: 0 }}>No activity yet.</div>}
      {events?.map((e, i) => {
        const [bg, fg] = TONES[e.tone] || TONES.info
        return (
          <div className="tl-row" key={e.id}>
            <div className="tl-rail"><div className="tl-dot" style={{ background: bg, color: fg }}><Icon name={EVENT_ICONS[e.type] || 'history'} /></div>{i < events.length - 1 && <div className="tl-line" />}</div>
            <div className="tl-text"><b>{e.text}</b><span>{relTime(e.at)}</span></div>
          </div>
        )
      })}
    </div>
  )
}
