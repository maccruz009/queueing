import { useState } from 'react'
import { errorMessage } from '../api'
import { useAuth } from '../auth'
import { Icon } from '../components/ui'
import { longDate } from '../format'

export default function LoginPage() {
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (!username.trim() || !password) return setError('Please enter your employee ID and password.')
    setBusy(true)
    try {
      await login(username, password, remember) // App redirects by role once user is set
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <header>
        <div className="brand">
          <img src="/medq-logo.png" alt="MEDQ logo" className="medq-logo" />
          <div className="brand-text"><b>MEDQ</b><span>Medical Mission Group Hospital</span></div>
        </div>
        <div className="date-pill"><Icon name="calendar_today" />{longDate()}</div>
      </header>
      <main>
        <div className="login-col">
          <div className="login-hero">
            <div className="badge"><Icon name="shield_person" /></div>
            <h1>Welcome back</h1>
            <span>Sign in to manage queues, counters and staff.</span>
          </div>
          <div className="tabbed">
            <form className="login-card" onSubmit={submit} noValidate>
              <label className="field">
                <span className="field-label">Employee ID</span>
                <div className="login-input">
                  <Icon name="person" />
                  <input value={username} onChange={(e) => { setUsername(e.target.value); setError('') }} placeholder="e.g. 2017-071" autoComplete="username" autoFocus />
                </div>
              </label>
              <label className="field">
                <span className="field-row">
                  <span className="field-label">Password</span>
                  <a href="#" onClick={(e) => { e.preventDefault(); setError('To reset your password, contact the IT Department or an administrator.') }}>Forgot password?</a>
                </span>
                <div className="login-input has-btn">
                  <Icon name="lock" />
                  <input type={showPw ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} placeholder="Enter your password" autoComplete="current-password" />
                  <button type="button" className="eye" onClick={() => setShowPw(!showPw)} title="Show password"><Icon name={showPw ? 'visibility_off' : 'visibility'} /></button>
                </div>
              </label>
              <label className="remember">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Keep me signed in on this device
              </label>
              {error && <div className="error-box" role="alert"><Icon name="error" />{error}</div>}
              <button type="submit" className="btn-primary signin" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}<Icon name="arrow_forward" />
              </button>
            </form>
          </div>
          <span className="login-help"><Icon name="support_agent" />Need access? Contact the IT Department.</span>
        </div>
      </main>
    </div>
  )
}
