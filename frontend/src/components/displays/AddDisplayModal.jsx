import { useState } from 'react'
import api, { errorMessage } from '../../api'
import { ErrorBox, Icon } from '../ui'
import { Toggle } from './DeviceParts'
import { DeptChips } from './DisplayDrawer'
import { MESH_URL, validPc } from './util'

/** Add a TV display (kind "display") or a kiosk (kind "kiosk"): pair → settings → PC details. */
export default function AddDisplayModal({ depts, onClose, onAdded, kind = 'display' }) {
  const kiosk = kind === 'kiosk'
  const noun = kiosk ? 'kiosk' : 'TV'
  const STEPS = ['Pair', kiosk ? 'Kiosk' : 'Board', 'PC details']
  const [step, setStep] = useState(1)
  const [f, setF] = useState({ code: '', paired: false, name: '', location: '', departments: [], print: true, hostname: '', ip: '', mac: '', mesh_url: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setError('') }

  const next = async () => {
    if (step === 1) {
      const raw = f.code.replace(/[^A-Z0-9]/gi, '').toUpperCase()
      if (raw.length !== 6) return setError(`Enter the 6-character code shown on the ${noun}.`)
      setBusy(true)
      try {
        const { data } = await api.get(`/displays/pairing/${raw}`, { params: { kind } })
        set({ paired: true, hostname: data.hostname || '', ip: data.ip || '', mac: data.mac || '' })
        setStep(2)
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setBusy(false)
      }
      return
    }
    if (step === 2) {
      if (!f.name.trim()) return setError(`Enter a name for this ${kiosk ? 'kiosk' : 'display'}.`)
      if (f.departments !== 'ALL' && !f.departments.length) return setError('Choose at least one department.')
      return setStep(3)
    }
    const v = validPc(f)
    if (v) return setError(v)
    setBusy(true)
    try {
      const { data } = await api.post('/displays', {
        kind,
        ...(kiosk ? { kiosk_settings: { print: f.print } } : {}),
        code: f.paired ? f.code : null,
        name: f.name.trim(),
        location: f.location.trim() || null,
        departments: f.departments,
        hostname: f.hostname.trim() || null,
        ip: f.ip.trim() || null,
        mac: f.mac.trim() ? f.mac.trim().toUpperCase() : null,
        mesh_url: f.mesh_url.trim() || null,
      })
      onAdded(data)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const back = () => (step === 1 ? onClose() : (setError(''), setStep(step - 1)))

  return (
    <div className="scrim" style={{ zIndex: 70 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal add-modal" role="dialog" aria-label={kiosk ? 'Add kiosk' : 'Add display'}>
        <div className="modal-head">
          <span><b>{kiosk ? 'Add kiosk' : 'Add display'}</b><small>Step {step} of 3 · {STEPS[step - 1]}</small></span>
          <button type="button" className="modal-close" onClick={onClose} title="Close"><Icon name="close" /></button>
        </div>
        <div className="add-bars">{[1, 2, 3].map((i) => <span key={i} className={i <= step ? 'on' : ''} />)}</div>

        {step === 1 && (
          <>
            <div className="add-pair">
              <div className="add-pair-icon"><Icon name="cast" /></div>
              <span>{kiosk
                ? 'Run start-kiosk.bat pair on the kiosk PC (or open /kiosk?pair=1). Enter the 6-character code it shows.'
                : "Open the Display Board on the TV's PC. Enter the 6-character code it shows."}</span>
              <input
                className={`add-code${error ? ' bad' : ''}`}
                value={f.code}
                placeholder="K7Q-4MD"
                autoFocus
                onChange={(e) => {
                  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
                  set({ code: raw.length > 3 ? `${raw.slice(0, 3)}-${raw.slice(3)}` : raw })
                }}
                onKeyDown={(e) => e.key === 'Enter' && next()}
              />
            </div>
            <div className="add-or"><span />or<span /></div>
            <button type="button" className="btn-outline add-manual" onClick={() => { set({ paired: false, hostname: '', ip: '' }); setStep(2) }}>
              <Icon name="edit_note" />Add manually
            </button>
          </>
        )}

        {step === 2 && (
          <>
            {f.paired && (
              <div className="add-ok"><Icon name="link" />
                <span>Paired with {f.hostname || `the ${noun}`}. {kiosk ? 'The kiosk switches to managed mode' : 'The TV will show the board'} once you finish.</span></div>
            )}
            <label className="field"><span className="field-label">{kiosk ? 'Kiosk name' : 'Display name'}</span>
              <input className="modal-input" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder={kiosk ? 'e.g. Lobby Kiosk' : 'e.g. TV – Pharmacy'} autoFocus /></label>
            <label className="field"><span className="field-label">Location</span>
              <input className="modal-input" value={f.location} onChange={(e) => set({ location: e.target.value })} placeholder={kiosk ? 'e.g. Ground Floor, main entrance' : 'e.g. Ground Floor, Pharmacy window'} /></label>
            <div className="field"><span className="field-label">{kiosk ? 'Departments offered' : 'Departments shown'}</span>
              <DeptChips value={f.departments} depts={depts} onChange={(v) => set({ departments: v })} /></div>
            {kiosk && <Toggle on={f.print} title="Print tickets" sub="Silent printing needs the kiosk launcher" onClick={() => set({ print: !f.print })} />}
          </>
        )}

        {step === 3 && (
          <>
            {f.paired && (f.hostname || f.ip) && <span className="add-auto"><Icon name="auto_awesome" />Filled in from the paired {noun}{f.mac ? ', including the MAC for Wake' : ''}.</span>}
            <div className="dr-grid">
              <label className="field"><span className="field-label">Hostname</span>
                <input className="modal-input" value={f.hostname} onChange={(e) => set({ hostname: e.target.value })} placeholder={kiosk ? 'e.g. MMG-KIOSK-2' : 'e.g. MMG-TV-PHR'} /></label>
              <label className="field"><span className="field-label">IP address</span>
                <input className="modal-input" value={f.ip} onChange={(e) => set({ ip: e.target.value })} placeholder="e.g. 192.168.30.70" /></label>
            </div>
            <label className="field"><span className="field-label">MAC address <small className="opt">· optional</small></span>
              <input className="modal-input" value={f.mac} onChange={(e) => set({ mac: e.target.value })} placeholder="3C:7C:3F:12:AB:9E" />
              <small className="dr-help">Required for Wake. Format: six pairs, e.g. 3C:7C:3F:12:AB:9E</small></label>
            <label className="field"><span className="field-label">MeshCentral device link <small className="opt">· optional</small></span>
              <input className="modal-input" value={f.mesh_url} onChange={(e) => set({ mesh_url: e.target.value })} placeholder={`${MESH_URL}/?gotonode=…&viewmode=11`} /></label>
          </>
        )}

        <ErrorBox>{error}</ErrorBox>
        <div className="modal-actions">
          <button type="button" className="btn-cancel" onClick={back}>{step === 1 ? 'Cancel' : 'Back'}</button>
          <button type="button" className="btn-primary" onClick={next} disabled={busy}>{step === 3 ? (kiosk ? 'Add kiosk' : 'Add display') : step === 1 ? 'Pair' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}
