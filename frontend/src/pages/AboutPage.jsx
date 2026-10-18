import { APP_NAME, APP_VERSION, DEPLOYED, DEVELOPER, DEV_STARTED, TECH_STACK } from '../about'
import { Icon } from '../components/ui'

const niceDate = (ymd) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

export default function AboutPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="card about-hero">
        <img src="/medq-logo.png" alt="MEDQ logo" className="medq-logo" />
        <div className="about-hero-text">
          <h2>{APP_NAME}</h2>
          <span>Developed by <b>{DEVELOPER}</b></span>
        </div>
        <span className="about-version">Version {APP_VERSION}</span>
      </div>

      <div className="about-dates">
        <div className="kpi">
          <div className="kpi-top"><span>Development started</span><div className="kpi-icon"><Icon name="code" /></div></div>
          <span className="about-date">{niceDate(DEV_STARTED)}</span>
        </div>
        <div className="kpi">
          <div className="kpi-top"><span>Deployed</span><div className="kpi-icon"><Icon name="rocket_launch" /></div></div>
          <span className="about-date">{niceDate(DEPLOYED)}</span>
        </div>
      </div>

      <div className="card about-stack">
        <span className="card-title">Tech stack</span>
        <div className="about-groups">
          {TECH_STACK.map(([group, icon, items]) => (
            <div className="about-group" key={group}>
              <div className="about-group-head"><span className="kpi-icon"><Icon name={icon} /></span><b>{group}</b></div>
              {items.map(([name, detail, logo]) => (
                <div className="about-item about-tech" key={name}>
                  <span className="about-logo">{logo.startsWith('/') ? <img src={logo} alt="" /> : <Icon name={logo} />}</span>
                  <span className="about-tech-text"><b>{name}</b><span>{detail}</span></span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
