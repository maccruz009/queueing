import { useCallback, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { APP_VERSION } from '../about'
import { useAuth } from '../auth'
import { initials, longDate } from '../format'
import { Icon } from './ui'

/** Sidebar groups: [label, [[path, label, icon, newTab?], …]]. newTab: a full-screen page outside the admin. */
const NAV = [
  ['Overview', [['/dashboard', 'Dashboard', 'space_dashboard'], ['/reports', 'Reports', 'bar_chart']]],
  ['Queue setup', [['/departments', 'Departments', 'apartment']]],
  ['Devices', [['/displays', 'Displays', 'tv'], ['/kiosks', 'Kiosks', 'point_of_sale'], ['/flow', 'Patient Flow', 'directions_walk', true]]],
  ['Administration', [['/users', 'Users', 'group'], ['/about', 'About', 'info']]],
]

const TITLES = {
  '/dashboard': ['Dashboard', "Live overview of today's queues"],
  '/reports': ['Reports', 'Daily history and performance over time'],
  '/departments': ['Departments', 'Windows, counters and staff assignments'],
  '/displays': ['Displays', 'TV boards, ads and remote control'],
  '/kiosks': ['Kiosks', 'Self-service kiosks, printing and remote control'],
  '/users': ['Users', 'Manage admin and staff accounts'],
  '/about': ['About', 'Version, developer and technology'],
}

export default function AdminLayout() {
  const { user, logout } = useAuth()
  const { pathname } = useLocation()
  const [toast, setToast] = useState(null)
  const timer = useRef()

  const flash = useCallback((text, kind = 'ok') => {
    clearTimeout(timer.current)
    setToast({ text, kind })
    timer.current = setTimeout(() => setToast(null), 2600)
  }, [])

  const [title, sub] = TITLES[pathname] || TITLES['/dashboard']

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="side-brand">
          <img src="/medq-logo.png" alt="MEDQ logo" className="medq-logo" />
          <div><b>MEDQ</b><span>Queue Admin</span><Link to="/about" className="side-version" title="About this system">v{APP_VERSION}</Link></div>
        </div>
        <nav className="side-nav">
          {NAV.map(([group, items]) => (
            <div className="side-group" key={group} role="group" aria-label={group}>
              <span className="side-group-label">{group}</span>
              {items.map(([to, label, icon, newTab]) => (newTab
                ? <a key={to} href={to} target="_blank" rel="noopener" title={`${label} (opens in a new tab)`}><Icon name={icon} /><span>{label}</span><Icon name="open_in_new" className="side-ext" /></a>
                : <NavLink key={to} to={to} title={label}><Icon name={icon} /><span>{label}</span></NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div style={{ flex: 1 }} />
        <div className="me">
          <div className="avatar">{initials(user.name)}</div>
          <div className="me-text"><b>{user.name}</b><span>Administrator</span></div>
          <button type="button" className="logout" onClick={logout} title="Log out"><Icon name="logout" /></button>
        </div>
      </aside>

      <main className="content">
        <div className="content-inner">
          <div className="page-head">
            <div><h1>{title}</h1><span>{sub}</span></div>
            <div className="date-chip"><Icon name="calendar_today" />{longDate()}</div>
          </div>
          <Outlet context={{ flash }} />
        </div>
      </main>

      {toast && (
        <div className={`toast${toast.kind === 'error' ? ' error' : ''}`} role="status">
          <Icon name={toast.kind === 'error' ? 'error' : 'check_circle'} />{toast.text}
        </div>
      )}
    </div>
  )
}
