import { useEffect, useState } from 'react'
import { Icon } from '../ui'

/** { icon, title, body, label, cancel, danger, run } — run may be async. */
export default function ConfirmModal({ confirm, onClose }) {
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const ok = async () => {
    setBusy(true)
    try { await confirm.run?.() } finally { setBusy(false); onClose() }
  }

  return (
    <div className="scrim" style={{ zIndex: 80 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal cf-modal" role="alertdialog" aria-label={confirm.title}>
        <div className={`cf-icon${confirm.danger ? ' danger' : ''}`}><Icon name={confirm.icon || 'help'} /></div>
        <span className="cf-title">{confirm.title}</span>
        <span className="cf-body">{confirm.body}</span>
        <div className="modal-actions">
          <button type="button" className="btn-cancel" onClick={onClose}>{confirm.cancel || 'Cancel'}</button>
          <button type="button" className={confirm.danger ? 'btn-danger' : 'btn-primary'} onClick={ok} disabled={busy}>{confirm.label || 'Confirm'}</button>
        </div>
      </div>
    </div>
  )
}
