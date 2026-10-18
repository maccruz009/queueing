import { Icon } from '../ui'
import { relTime } from './util'

/** A PC usually takes this long from Wake to a running board or kiosk; the bar fills over it. */
const BOOT_MS = 180000

/**
 * The dark "Offline / Starting up… / Didn't wake up" screen over a card's preview,
 * with a progress bar while waking. Shared by TV displays and kiosks.
 */
export default function PowerOverlay({ d, offIcon, opening }) {
  const st = d.status
  const wakePct = st === 'waking' && d.wake_sent_at
    ? Math.min(95, Math.round(((Date.now() - new Date(d.wake_sent_at)) / BOOT_MS) * 92))
    : 0
  return (
    <div className="pv-dark">
      <div className={`pv-dark-icon ${st}`}><Icon name={st === 'waking' ? 'power_settings_new' : st === 'failed' ? 'error' : offIcon} /></div>
      <span className="pv-dark-title">{st === 'waking' ? 'Starting up…' : st === 'failed' ? "Didn't wake up" : 'Offline'}</span>
      <span className="pv-dark-sub">
        {st === 'waking' ? `Waiting for the ${opening} to open` : d.last_seen_at ? `Last seen ${relTime(d.last_seen_at)}` : d.paired ? 'Never connected' : 'Not paired yet'}
      </span>
      {st === 'waking' && <div className="pv-prog"><div style={{ width: `${wakePct}%` }} /></div>}
    </div>
  )
}
