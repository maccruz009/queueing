import { useMemo, useState } from 'react'
import api, { errorMessage } from '../../api'
import { ErrorBox, Icon, Segmented } from '../ui'
import BoardPreview from './BoardPreview'
import { ActivityList, PcTab, Toggle } from './DeviceParts'
import { CHECKLIST, fmtDur, statusInfo, validPc } from './util'

const TABS = [{ value: 'board', label: 'Board' }, { value: 'ads', label: 'Ads' }, { value: 'pc', label: 'PC & remote' }, { value: 'activity', label: 'Activity' }]
const EDITABLE = ['name', 'location', 'departments', 'voice_rate', 'repeat_announcement', 'show_ads', 'playlist_id', 'ad_volume', 'ad_sound', 'hostname', 'ip', 'mac', 'mesh_url', 'auto_wake', 'auto_wake_time', 'auto_wake_days', 'auto_shutdown', 'auto_shutdown_time', 'auto_shutdown_days', 'checklist']

const pick = (d) => Object.fromEntries(EDITABLE.map((k) => [k, k === 'checklist' ? { ...d.checklist } : d[k]]))
const norm = (x) => JSON.stringify(EDITABLE.map((k) => (x[k] === '' ? null : x[k])))

export function DeptChips({ value, depts, onChange }) {
  const all = value === 'ALL'
  const arr = Array.isArray(value) ? value : []
  return (
    <div className="dchips">
      {[{ code: 'ALL', name: 'All departments', icon: 'apartment' }, ...depts].map((d) => {
        const on = d.code === 'ALL' ? all : arr.includes(d.code)
        const next = d.code === 'ALL' ? (all ? [] : 'ALL') : (arr.includes(d.code) ? arr.filter((x) => x !== d.code) : [...arr, d.code])
        return (
          // Inactive departments can be picked ahead of time; the board/kiosk hides them until switched on.
          <button type="button" key={d.code} className={`dchip${on ? ' on' : ''}`} onClick={() => onChange(next)}
            title={d.is_active === false ? 'Inactive: not shown until switched on in Departments' : undefined}>
            <Icon name={on ? 'check' : d.icon} />{d.name}{d.is_active === false && <small className="dchip-off">inactive</small>}
          </button>
        )
      })}
    </div>
  )
}

export default function DisplayDrawer({ display, depts, playlists, initialTab = 'board', checklistOpen = false, clock, onClose, onSaved, onPaired, confirm }) {
  const [draft, setDraft] = useState(() => pick(display))
  const [tab, setTab] = useState(initialTab)
  const [ckOpen, setCkOpen] = useState(checklistOpen)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const dirty = norm(draft) !== norm(pick(display))
  const set = (patch) => { setDraft((d) => ({ ...d, ...patch })); setError('') }
  const st = statusInfo(display)
  const pl = playlists.find((p) => p.id === draft.playlist_id)

  // Preview reflects the draft, shown as a live board.
  const preview = useMemo(() => ({
    ...display, ...draft,
    status: 'online',
    current_call: display.current_call || 'R-012 → Window 2',
  }), [display, draft])

  const close = () => {
    if (!dirty) return onClose()
    confirm({
      danger: true, icon: 'edit_off', title: 'Discard changes?', body: `You have unsaved changes to ${display.name}.`,
      label: 'Discard', cancel: 'Keep editing', run: onClose,
    })
  }

  const save = async () => {
    if (!dirty) return onClose()
    if (!draft.name.trim()) { setTab('board'); return setError('Enter a display name.') }
    if (draft.departments !== 'ALL' && !draft.departments.length) { setTab('board'); return setError('Choose at least one department.') }
    const v = validPc(draft)
    if (v) { setTab('pc'); return setError(v) }
    setBusy(true)
    try {
      const body = { ...draft, name: draft.name.trim(), mac: draft.mac ? draft.mac.trim().toUpperCase() : null }
      const { data } = await api.patch(`/displays/${display.id}`, body)
      onSaved(data)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const testVoice = () => {
    try {
      speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance('Now calling R, 0 1 2. Please proceed to O P D, Window 2.')
      u.lang = 'en-US'
      u.rate = Number(draft.voice_rate)
      const voices = speechSynthesis.getVoices()
      const v = voices.find((x) => x.name === display.voice_name) || voices.find((x) => /zira|female|samantha|aria|jenny/i.test(x.name)) || voices.find((x) => /^en/i.test(x.lang))
      if (v) u.voice = v
      speechSynthesis.speak(u)
    } catch { /* no speech */ }
  }


  return (
    <>
      <div className="dr-scrim" onClick={close} />
      <aside className="drawer" role="dialog" aria-label={`${display.name} settings`}>
        <div className="dr-head">
          <div className="dr-icon"><Icon name="tv" /></div>
          <div className="dr-title"><b>{draft.name || display.name}</b><span>{[display.location, display.ip].filter(Boolean).join(' · ')}</span></div>
          <span className="st-pill" style={{ background: st.bg, color: st.fg }}><i style={{ background: st.dot }} />{st.label}</span>
          <button type="button" className="modal-close" onClick={close} title="Close"><Icon name="close" /></button>
        </div>
        <div className="dr-tabs"><Segmented className="full" options={TABS} value={tab} onChange={setTab} /></div>

        <div className="dr-body">
          {tab === 'board' && (
            <>
              <div className="field">
                <span className="dr-label-row"><span className="field-label">Live preview</span><small>Updates as you edit</small></span>
                <BoardPreview d={preview} depts={depts} clock={clock} />
              </div>
              <div className="dr-grid">
                <label className="field"><span className="field-label">Display name</span>
                  <input className="modal-input" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. TV – OPD Lobby" /></label>
                <label className="field"><span className="field-label">Location</span>
                  <input className="modal-input" value={draft.location || ''} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Ground Floor, OPD waiting area" /></label>
              </div>
              <div className="field"><span className="field-label">Departments shown</span>
                <DeptChips value={draft.departments} depts={depts} onChange={(v) => set({ departments: v })} /></div>
              <div className="field">
                <span className="dr-label-row"><span className="field-label">Voice speed</span><b className="dr-val">{Number(draft.voice_rate).toFixed(2)}×</b></span>
                <div className="dr-slider">
                  <small>Slower</small>
                  <input type="range" min="0.6" max="1.3" step="0.05" value={draft.voice_rate} onChange={(e) => set({ voice_rate: Number(e.target.value) })} />
                  <small>Faster</small>
                  <button type="button" className="btn-outline" onClick={testVoice}><Icon name="play_circle" />Test voice</button>
                </div>
                <span className="dr-note"><Icon name="record_voice_over" />{display.voice_name || 'Voice is reported once the board connects'}</span>
              </div>
              <Toggle on={draft.repeat_announcement} title="Repeat each call" sub="The number is announced twice" onClick={() => set({ repeat_announcement: !draft.repeat_announcement })} />
            </>
          )}

          {tab === 'ads' && (
            <>
              <Toggle on={draft.show_ads} title="Show ads" sub="Photos and videos play beside the queue" onClick={() => set({ show_ads: !draft.show_ads })} />
              <div className="dr-stack" style={{ opacity: draft.show_ads ? 1 : 0.45, pointerEvents: draft.show_ads ? 'auto' : 'none' }}>
                <label className="field"><span className="field-label">Playlist</span>
                  <select className="modal-input" value={draft.playlist_id ?? ''} onChange={(e) => set({ playlist_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">No playlist</option>
                    {playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <small className="dr-help">{pl ? `${pl.items.length} items · loop ${fmtDur(pl.loop_sec)}` : 'The ad area shows the hospital logo.'}</small>
                </label>
                <div className="field">
                  <span className="dr-label-row"><span className="field-label">Ad volume</span><b className="dr-val">{draft.ad_volume}</b></span>
                  <div className="dr-slider"><Icon name="volume_mute" /><input type="range" min="0" max="100" step="5" value={draft.ad_volume} onChange={(e) => set({ ad_volume: Number(e.target.value) })} /><Icon name="volume_up" /></div>
                </div>
                <Toggle on={draft.ad_sound} title="Ad sound" sub="Play the audio track of video ads" onClick={() => set({ ad_sound: !draft.ad_sound })} />
                <div className="dr-info"><Icon name="volume_down" />Ads are muted automatically while a number is being called.</div>
              </div>
            </>
          )}

          {tab === 'pc' && <PcTab draft={draft} set={set} device={display} noun="TV" versionLabel="Board version" flagsMissing="Missing autoplay flag" checklist={CHECKLIST} ckOpen={ckOpen} setCkOpen={setCkOpen} onPaired={onPaired} />}

          {tab === 'activity' && <ActivityList deviceId={display.id} />}
        </div>

        {error && <div style={{ margin: '0 24px 12px' }}><ErrorBox>{error}</ErrorBox></div>}
        <div className="dr-foot">
          {dirty ? <span className="dr-dirty"><i />Unsaved changes</span> : <span className="dr-clean">No changes</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn-cancel dr-btn" onClick={close}>Cancel</button>
          <button type="button" className="btn-primary dr-btn" onClick={save} disabled={busy} style={{ opacity: dirty ? 1 : 0.55 }}>Save</button>
        </div>
      </aside>
    </>
  )
}
