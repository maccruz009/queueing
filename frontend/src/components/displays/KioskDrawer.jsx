import { useState } from 'react'
import api, { errorMessage } from '../../api'
import { ErrorBox, Icon, Segmented } from '../ui'
import { ActivityList, PcTab, Toggle } from './DeviceParts'
import { DeptChips } from './DisplayDrawer'
import KioskPreview from './KioskPreview'
import { KIOSK_CHECKLIST, statusInfo, validPc } from './util'

const TABS = [{ value: 'kiosk', label: 'Kiosk' }, { value: 'pc', label: 'PC & remote' }, { value: 'activity', label: 'Activity' }]
const EDITABLE = ['name', 'location', 'departments', 'kiosk_settings', 'hostname', 'ip', 'mac', 'mesh_url', 'auto_wake', 'auto_wake_time', 'auto_wake_days', 'auto_shutdown', 'auto_shutdown_time', 'auto_shutdown_days', 'checklist']

const pick = (k) => Object.fromEntries(EDITABLE.map((x) => [x, x === 'checklist' || x === 'kiosk_settings' ? { ...k[x] } : k[x]]))
const norm = (x) => JSON.stringify(EDITABLE.map((k) => (x[k] === '' ? null : x[k])))

/** Admin → Kiosks → a kiosk's settings (Kiosk / PC & remote / Activity). */
export default function KioskDrawer({ kiosk, depts, initialTab = 'kiosk', checklistOpen = false, onClose, onSaved, onPaired, confirm }) {
  const [draft, setDraft] = useState(() => pick(kiosk))
  const [tab, setTab] = useState(initialTab)
  const [ckOpen, setCkOpen] = useState(checklistOpen)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const dirty = norm(draft) !== norm(pick(kiosk))
  const set = (patch) => { setDraft((d) => ({ ...d, ...patch })); setError('') }
  const ks = draft.kiosk_settings
  const setKs = (patch) => set({ kiosk_settings: { ...draft.kiosk_settings, ...patch } })
  const st = statusInfo(kiosk)

  const close = () => {
    if (!dirty) return onClose()
    confirm({
      danger: true, icon: 'edit_off', title: 'Discard changes?', body: `You have unsaved changes to ${kiosk.name}.`,
      label: 'Discard', cancel: 'Keep editing', run: onClose,
    })
  }

  const save = async () => {
    if (!dirty) return onClose()
    if (!draft.name.trim()) { setTab('kiosk'); return setError('Enter a kiosk name.') }
    if (draft.departments !== 'ALL' && !draft.departments.length) { setTab('kiosk'); return setError('Choose at least one department.') }
    if (ks.one_button && (draft.departments === 'ALL' || draft.departments.length !== 1)) { setTab('kiosk'); return setError('A one-button kiosk must offer exactly one department.') }
    const v = validPc(draft)
    if (v) { setTab('pc'); return setError(v) }
    setBusy(true)
    try {
      const body = { ...draft, name: draft.name.trim(), mac: draft.mac ? draft.mac.trim().toUpperCase() : null }
      const { data } = await api.patch(`/displays/${kiosk.id}`, body)
      onSaved(data)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <>
      <div className="dr-scrim" onClick={close} />
      <aside className="drawer" role="dialog" aria-label={`${kiosk.name} settings`}>
        <div className="dr-head">
          <div className="dr-icon"><Icon name="point_of_sale" /></div>
          <div className="dr-title"><b>{draft.name || kiosk.name}</b><span>{[kiosk.location, kiosk.ip].filter(Boolean).join(' · ')}</span></div>
          <span className="st-pill" style={{ background: st.bg, color: st.fg }}><i style={{ background: st.dot }} />{st.label}</span>
          <button type="button" className="modal-close" onClick={close} title="Close"><Icon name="close" /></button>
        </div>
        <div className="dr-tabs"><Segmented className="full" options={TABS} value={tab} onChange={setTab} /></div>

        <div className="dr-body">
          {tab === 'kiosk' && (
            <>
              <div className="field">
                <span className="dr-label-row"><span className="field-label">Preview</span><small>Updates as you edit</small></span>
                <KioskPreview k={{ ...kiosk, ...draft, status: 'online' }} depts={depts} />
              </div>
              <div className="dr-grid">
                <label className="field"><span className="field-label">Kiosk name</span>
                  <input className="modal-input" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Lobby Kiosk" /></label>
                <label className="field"><span className="field-label">Location</span>
                  <input className="modal-input" value={draft.location || ''} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Ground Floor, main entrance" /></label>
              </div>
              <div className="field"><span className="field-label">Departments offered</span>
                <DeptChips value={draft.departments} depts={depts} onChange={(v) => set({ departments: v })} /></div>
              <Toggle on={!!ks.one_button} title="One-button kiosk" sub='One "Get your number" button: Regular tickets only, for one department (no patient type or department screens)' onClick={() => setKs({ one_button: !ks.one_button })} />
              {ks.one_button && (draft.departments === 'ALL' || draft.departments.length !== 1) && <small className="dr-help">Choose exactly one department above.</small>}
              <Toggle on={ks.print} title="Print tickets" sub="Prints each ticket on the kiosk's default printer" onClick={() => setKs({ print: !ks.print })} />
              <div className="field">
                <span className="dr-label-row"><span className="field-label">Return to start</span><b className="dr-val">{ks.return_sec} s</b></span>
                <div className="dr-slider">
                  <small>5 s</small>
                  <input type="range" min="5" max="60" step="5" value={ks.return_sec} onChange={(e) => setKs({ return_sec: Number(e.target.value) })} />
                  <small>60 s</small>
                </div>
                <small className="dr-help">How long the ticket screen stays before the kiosk goes back to the welcome screen.</small>
              </div>
              <Toggle on={ks.show_ahead} title='Show "Ahead of you"' sub="How many patients are before this ticket" onClick={() => setKs({ show_ahead: !ks.show_ahead })} />
            </>
          )}

          {tab === 'pc' && (
            <PcTab draft={draft} set={set} device={kiosk} noun="kiosk" versionLabel="Kiosk version" flagsMissing="Not started by the launcher"
              checklist={KIOSK_CHECKLIST} ckOpen={ckOpen} setCkOpen={setCkOpen} onPaired={onPaired} />
          )}

          {tab === 'activity' && <ActivityList deviceId={kiosk.id} />}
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
