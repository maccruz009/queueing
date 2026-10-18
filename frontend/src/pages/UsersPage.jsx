import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { useAuth } from '../auth'
import { ErrorBox, Icon, Modal, PasswordInput, Segmented, Skeleton, Switch } from '../components/ui'
import { initials, lastLogin } from '../format'

const ROLE_FILTERS = [{ value: 'all', label: 'All' }, { value: 'admin', label: 'Admin' }, { value: 'staff', label: 'Staff' }]
const ROLES = [{ value: 'staff', label: 'Staff' }, { value: 'admin', label: 'Admin' }]
const roleName = (r) => (r === 'admin' ? 'Admin' : 'Staff')

export default function UsersPage() {
  const { flash } = useOutletContext()
  const { user: me } = useAuth()
  const [users, setUsers] = useState(null)
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('all')
  const [modal, setModal] = useState(null) // { type: 'add' } | { type: 'reset', user } | { type: 'delete', user }

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/users')
      setUsers(data)
    } catch (err) {
      flash(errorMessage(err), 'error')
    }
  }, [flash])

  useEffect(() => { load() }, [load])

  const toggle = async (u) => {
    setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, is_active: !u.is_active } : x)))
    try {
      await api.patch(`/users/${u.id}`, { is_active: !u.is_active })
    } catch (err) {
      flash(errorMessage(err), 'error')
      load()
    }
  }

  const closeAnd = (text) => { setModal(null); if (text) flash(text); load() }

  if (!users) return <Skeleton variant="table" label="Loading users…" />

  const q = query.trim().toLowerCase()
  const rows = users.filter((u) => (role === 'all' || u.role === role) && (!q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)))

  return (
    <div className="card users">
      <div className="users-bar">
        <div className="search"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or employee ID" /></div>
        <Segmented className="lg" options={ROLE_FILTERS} value={role} onChange={setRole} />
        <div style={{ flex: 1 }} />
        <button type="button" className="btn-primary btn-add" onClick={() => setModal({ type: 'add' })}><Icon name="person_add" />Add user</button>
      </div>

      <div className="u-table">
        <div className="u-row th"><span>USER</span><span>ROLE</span><span>ASSIGNED TO</span><span>LAST LOGIN</span><span>STATUS</span><span /></div>
        {rows.map((u) => (
          <div className="u-row" key={u.id}>
            <span className="u-who">
              <span className={`u-av${u.role === 'admin' ? ' admin' : ''}`}>{initials(u.name)}</span>
              <span className="u-names">
                <b>{u.name}</b>
                <span>{u.hr_user_id ? `ID ${u.username} · HR` : `@${u.username} · Local`}</span>
                {!u.is_active && u.disabled_reason && <span style={{ color: '#b45309' }}>{u.disabled_reason}</span>}
              </span>
            </span>
            <span><span className={`role-pill${u.role === 'admin' ? ' admin' : ''}`}>{roleName(u.role)}</span></span>
            <span className={`u-assigned${u.assignment ? ' set' : ''}`}>{u.assignment || (u.role === 'admin' ? 'Not applicable' : 'Unassigned')}</span>
            <span className="u-last">{lastLogin(u.last_login_at)}</span>
            <Switch on={u.is_active} onLabel="Active" offLabel="Inactive" onClick={() => toggle(u)} disabled={u.id === me.id} />
            <span className="u-actions">
              <button type="button" className="icon-btn" title="Change / reset password" aria-label={`Reset password for ${u.name}`} onClick={() => setModal({ type: 'reset', user: u })}><Icon name="key" /></button>
              <button type="button" className="icon-btn danger" title={u.id === me.id ? "You can't delete your own account" : 'Delete user'} aria-label={`Delete ${u.name}`} onClick={() => setModal({ type: 'delete', user: u })} disabled={u.id === me.id}><Icon name="delete" /></button>
            </span>
          </div>
        ))}
        {rows.length === 0 && <div className="empty-row">No users match your search.</div>}
      </div>

      {modal?.type === 'add' && <AddUserModal onClose={() => setModal(null)} onSaved={closeAnd} />}
      {modal?.type === 'reset' && <ResetPasswordModal user={modal.user} onClose={() => setModal(null)} onSaved={closeAnd} />}
      {modal?.type === 'delete' && <DeleteUserModal user={modal.user} onClose={() => setModal(null)} onSaved={closeAnd} />}
    </div>
  )
}

function useSubmit(onSaved) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (request, success) => {
    setBusy(true)
    try {
      await request()
      onSaved(success)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return { error, setError, busy, submit }
}

function Actions({ onClose, onSave, busy, label = 'Save', danger }) {
  return (
    <div className="modal-actions">
      <button type="button" className="btn-cancel" onClick={onClose}>Cancel</button>
      <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} onClick={onSave} disabled={busy}>{label}</button>
    </div>
  )
}

function AddUserModal({ onClose, onSaved }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [role, setRole] = useState('staff')
  const [show, setShow] = useState(false)
  const { error, setError, busy, submit } = useSubmit(onSaved)
  const timer = useRef()

  const search = (q) => {
    setQuery(q)
    setError('')
    clearTimeout(timer.current)
    if (q.trim().length < 2) { setResults([]); return }
    timer.current = setTimeout(async () => {
      setSearching(true)
      try {
        const { data } = await api.get('/hr/employees', { params: { q: q.trim() } })
        setResults(data)
      } catch (err) {
        setResults([])
        setError(errorMessage(err))
      } finally {
        setSearching(false)
      }
    }, 280)
  }

  const pick = (e) => { setPicked(e); setQuery(''); setResults([]); setError('') }

  const save = () => {
    if (!picked) return setError('Pick an employee from HR.')
    if (password.length < 8) return setError('Password must be at least 8 characters.')
    if (password !== confirm) return setError('Passwords do not match.')
    submit(() => api.post('/users', { employee_id: picked.employee_id, role, password, password_confirmation: confirm }), `${picked.full_name} added`)
  }

  return (
    <Modal title="Add user" subtitle="Pick an employee from HR. They sign in with their employee ID." onClose={onClose}>
      <div className="field">
        <span className="field-label">Employee</span>
        {picked ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, border: '1px solid #e5e7eb', borderRadius: 10, padding: '10px 12px' }}>
            <span className="u-names"><b>{picked.full_name}</b><span>ID {picked.employee_id}{picked.position ? ` · ${picked.position}` : ''}</span></span>
            <button type="button" className="btn-outline-sm" onClick={() => setPicked(null)}>Change</button>
          </div>
        ) : (
          <>
            <input className="modal-input" value={query} onChange={(e) => search(e.target.value)} placeholder="Type a name or employee ID" autoComplete="off" autoFocus />
            {searching && <span className="modal-note">Searching HR…</span>}
            {results.length > 0 && (
              <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 10, marginTop: 6 }}>
                {results.map((e) => (
                  <button type="button" key={e.employee_id} onClick={() => pick(e)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', background: 'none', border: 0, borderBottom: '1px solid #f3f4f6', cursor: 'pointer' }}>
                    <b>{e.full_name}</b>
                    <span style={{ display: 'block', fontSize: 12, color: '#6b7280' }}>ID {e.employee_id}{e.position ? ` · ${e.position}` : ''}{e.department_name ? ` · ${e.department_name}` : ''}</span>
                  </button>
                ))}
              </div>
            )}
            {!searching && query.trim().length >= 2 && results.length === 0 && !error && <span className="modal-note">No active employee matches.</span>}
          </>
        )}
      </div>
      <label className="field">
        <span className="field-label">Password</span>
        <PasswordInput value={password} onChange={(v) => { setPassword(v); setError('') }} placeholder="At least 8 characters" show={show} onToggle={() => setShow(!show)} />
      </label>
      <label className="field">
        <span className="field-label">Confirm password</span>
        <PasswordInput value={confirm} onChange={(v) => { setConfirm(v); setError('') }} placeholder="Re-enter password" show={show} onToggle={() => setShow(!show)} />
      </label>
      <ErrorBox>{error}</ErrorBox>
      <div className="field">
        <span className="field-label">Role</span>
        <Segmented className="lg full" options={ROLES} value={role} onChange={setRole} />
      </div>
      <Actions onClose={onClose} onSave={save} busy={busy} label="Add user" />
    </Modal>
  )
}

function ResetPasswordModal({ user, onClose, onSaved }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const { error, setError, busy, submit } = useSubmit(onSaved)

  const save = () => {
    if (password.length < 8) return setError('Password must be at least 8 characters.')
    if (password !== confirm) return setError('Passwords do not match.')
    submit(() => api.put(`/users/${user.id}/password`, { password, password_confirmation: confirm }), `Password updated for ${user.name}`)
  }

  return (
    <Modal title="Change password" subtitle={`For ${user.name} (@${user.username})`} onClose={onClose}>
      <label className="field">
        <span className="field-label">New password</span>
        <PasswordInput value={password} onChange={(v) => { setPassword(v); setError('') }} placeholder="At least 8 characters" show={show} onToggle={() => setShow(!show)} autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Confirm new password</span>
        <PasswordInput value={confirm} onChange={(v) => { setConfirm(v); setError('') }} placeholder="Re-enter new password" show={show} onToggle={() => setShow(!show)} />
      </label>
      <span className="modal-note"><Icon name="info" />Share the new password with the user. They can change it from their Staff panel.</span>
      <ErrorBox>{error}</ErrorBox>
      <Actions onClose={onClose} onSave={save} busy={busy} />
    </Modal>
  )
}

function DeleteUserModal({ user, onClose, onSaved }) {
  const { error, busy, submit } = useSubmit(onSaved)

  return (
    <Modal title="Delete user" subtitle={`${user.name} (@${user.username})`} onClose={onClose}>
      <p className="modal-text">
        This permanently removes the account{user.assignment ? ` and frees ${user.assignment}` : ''}. Their name is also removed from the calls they made, so Reports can no longer show who served those patients.
      </p>
      {user.is_active && (
        <div className="u-suggest">
          <Icon name="person_off" />
          <span><b>Deactivate instead?</b> They can't sign in any more, and Reports keep their history. You can reactivate them later.</span>
          <button type="button" className="btn-outline-sm" disabled={busy} onClick={() => submit(() => api.patch(`/users/${user.id}`, { is_active: false }), `${user.name} deactivated`)}>Deactivate</button>
        </div>
      )}
      <ErrorBox>{error}</ErrorBox>
      <Actions onClose={onClose} busy={busy} danger label="Delete" onSave={() => submit(() => api.delete(`/users/${user.id}`), `${user.name} deleted`)} />
    </Modal>
  )
}
