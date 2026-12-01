import { Icon } from '../ui'
import PowerOverlay from './PowerOverlay'
import { longDate, timeOf } from '../../format'

const STEPS = [['badge', 'Select your patient type'], ['apartment', 'Choose a department'], ['receipt_long', 'Print and take your ticket']]

/**
 * A 16:9 miniature of the kiosk's welcome screen (same layout and colours as /kiosk; sizes in
 * container-query units so it scales with the card). Offline / Starting up… is drawn over it.
 */
export default function KioskPreview({ k, depts = [] }) {
  const st = k.status
  const live = ['online', 'stale'].includes(st)
  const print = k.kiosk_settings?.print
  const one = k.kiosk_settings?.one_button
  const code = Array.isArray(k.departments) ? k.departments[0] : null
  const dept = depts.find((d) => d.code === code)
  const deptName = dept?.name || code || 'Department'
  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  return (
    <div className="kpv">
      <div className="kpv-screen" style={{ opacity: st === 'stale' ? 0.4 : 1 }}>
        <div className="kpv-head">
          <div className="kpv-brand"><img src="/logo.png" alt="" /><div><b>Medical Mission Group Hospital</b><span>Outpatient Queueing</span></div></div>
          <div className="kpv-pills"><span><Icon name="calendar_today" />{longDate(now)}</span><span><Icon name="schedule" />{timeOf(now)}</span></div>
        </div>
        {one ? (
          <div className="kpv-main" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-evenly', textAlign: 'center', color: '#fff' }}>
            <div><b style={{ display: 'block', fontSize: '5.5cqw', lineHeight: 1 }}>{deptName}</b><small style={{ fontSize: '1.9cqw', opacity: 0.9 }}>{greeting}! Tap the button to get your queue number.</small></div>
            <span className="kpv-cta" style={{ width: '58%', height: '8cqw', borderRadius: '99cqw', background: '#fff', color: 'var(--blue)', fontSize: '3cqw' }}><Icon name="confirmation_number" />Get your number</span>
          </div>
        ) : (
          <div className="kpv-main">
            <div className="kpv-hero">
              <span>{greeting},</span>
              <b>Welcome! Let's get you in line.</b>
              <i /><i />
            </div>
            <div className="kpv-tabbed">
              <div className="kpv-card">
                <span className="kpv-card-title">Get your queue number in 3 steps</span>
                {STEPS.map(([icon, text], i) => (
                  <div className="kpv-step" key={icon}><span className="kpv-circle"><Icon name={icon} /></span><div><small>STEP {i + 1}</small><b>{text}</b></div></div>
                ))}
                <span className="kpv-cta">Get a queue number<Icon name="arrow_forward" /></span>
              </div>
            </div>
          </div>
        )}
        <div className="kpv-foot"><Icon name="accessible" />{one ? 'Senior Citizens and PWD: please get a priority number at the main kiosk' : 'Priority lanes for Senior Citizens and PWD'}</div>
        {!print && <span className="kpv-printoff"><Icon name="print_disabled" />Printing off</span>}
      </div>
      {st === 'stale' && (
        <div className="pv-center"><span className="pv-stale"><Icon name="sync_problem" />Not responding</span></div>
      )}
      {!live && <PowerOverlay d={k} offIcon="tv_off" opening="kiosk" />}
    </div>
  )
}
