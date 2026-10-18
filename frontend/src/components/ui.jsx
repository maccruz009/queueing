import { useEffect } from 'react'

export const Icon = ({ name, className = '' }) => <span className={`ms ${className}`} aria-hidden="true">{name}</span>

export function Switch({ on, onLabel, offLabel, onClick, disabled }) {
  return (
    <button type="button" className={`switch${on ? ' on' : ''}`} onClick={onClick} disabled={disabled} role="switch" aria-checked={on}>
      <span className="switch-track"><span className="switch-knob" /></span>
      {on ? onLabel : offLabel}
    </button>
  )
}

export function Segmented({ options, value, onChange, className = '' }) {
  return (
    <div className={`seg ${className}`}>
      {options.map((o) => (
        <button type="button" key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Modal({ title, subtitle, onClose, children, className = '' }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${className}`.trim()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <span><b>{title}</b>{subtitle && <small>{subtitle}</small>}</span>
          <button type="button" className="modal-close" onClick={onClose} title="Close"><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function ErrorBox({ children }) {
  if (!children) return null
  return <div className="error-box" role="alert"><Icon name="error" />{children}</div>
}

export function PasswordInput({ value, onChange, placeholder, show, onToggle, autoFocus }) {
  return (
    <div className="modal-pw">
      <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} autoComplete="new-password" />
      <button type="button" className="eye" onClick={onToggle} title="Show password"><Icon name={show ? 'visibility_off' : 'visibility'} /></button>
    </div>
  )
}

/**
 * Grey placeholder shaped like the page that is loading (instead of "Loading…" text), so the
 * layout doesn't jump when the data arrives. Variants: dashboard, report, table, split, cards, rows.
 */
export function Skeleton({ variant = 'table', label = 'Loading…' }) {
  const bar = (w, h = 14, key) => <span key={key} className="sk" style={{ width: w, height: h }} />
  const kpis = (n) => <div className="kpis">{Array.from({ length: n }, (_, i) => <div className="kpi" key={i}>{bar('50%')}{bar('35%', 30)}{bar('65%', 12)}</div>)}</div>
  const lines = (n) => Array.from({ length: n }, (_, i) => <div className="sk-row" key={i}>{bar(36, 36)}{bar(`${40 + ((i * 17) % 35)}%`)}{bar('12%')}</div>)
  const card = (body, key) => <div className="card sk-card" key={key}>{bar('28%', 18)}{body}</div>
  const chart = <div className="sk-chart">{Array.from({ length: 10 }, (_, i) => <span key={i} className="sk" style={{ height: `${25 + ((i * 37) % 70)}%` }} />)}</div>
  const body = {
    dashboard: <>{kpis(4)}<div className="dash-grid">{card(chart, 1)}{card(lines(5), 2)}</div></>,
    report: <>{kpis(6)}<div className="chart-grid">{card(chart, 1)}{card(chart, 2)}</div>{card(lines(5), 3)}</>,
    table: card(lines(7)),
    split: <><div className="card sk-card">{bar('30%', 18)}{bar('70%')}</div><div className="sk-split">{card(lines(5), 1)}{card(lines(4), 2)}</div></>,
    cards: <><div className="card sk-card sk-strip">{bar('18%', 28)}{bar('18%', 28)}{bar('18%', 28)}{bar('18%', 28)}</div><div className="sk-cards">{[1, 2, 3].map((k) => <div className="card sk-card" key={k}>{bar('100%', 150)}{bar('60%', 18)}{bar('80%')}{bar('45%')}</div>)}</div></>,
    rows: <div className="sk-rows">{lines(4)}</div>,
  }[variant]
  return <div className="sk-wrap" role="status" aria-label={label}>{body}</div>
}
