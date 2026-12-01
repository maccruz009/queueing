import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { Icon, Skeleton } from '../components/ui'
import AddDisplayModal from '../components/displays/AddDisplayModal'
import ConfirmModal from '../components/displays/ConfirmModal'
import KioskDrawer from '../components/displays/KioskDrawer'
import KioskPreview from '../components/displays/KioskPreview'
import { GROUPS, LIVE, autoShutdownLabel, autoWakeLabel, deptNames, relTime, statusInfo, uptime } from '../components/displays/util'
import '../displays.css'

/*
 * Admin → Kiosks. Kiosks are rows in /api/displays with kind = 'kiosk': same
 * pairing, heartbeat, status, Wake, Reload/Identify and MeshCentral as the TVs,
 * plus kiosk settings (departments offered, printing, return time, "Ahead of you").
 */
const POLL_MS = 5000
const FILTERS = ['All', 'Online', 'Offline', 'Attention']

const needsAttention = (k) => ['stale', 'failed'].includes(k.status) || k.attention.length > 0
const inGroup = (k, f) => f === 'All' || (f === 'Attention' ? needsAttention(k) : GROUPS[f].includes(k.status))
const WARN = {
  launcher: { cls: 'amber', icon: 'print_disabled', text: 'Not started by the launcher: printing will show a dialog.', link: 'Open setup checklist' },
  print: { cls: 'amber', icon: 'print', text: 'Last ticket may not have printed.', link: 'Check printer' },
}

export default function KiosksPage() {
  const { flash } = useOutletContext()
  const [kiosks, setKiosks] = useState(null)
  const [depts, setDepts] = useState([])
  const [filter, setFilter] = useState('All')
  const [menu, setMenu] = useState(null)
  const [drawer, setDrawer] = useState(null) // { id, tab, checklist }
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [tick, setTick] = useState(0)
  const lastCheck = useRef(0)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/displays', { params: { kind: 'kiosk' } })
      setKiosks(data)
      lastCheck.current = Date.now()
    } catch (err) {
      if (err.response?.status !== 401) flash(errorMessage(err), 'error')
    }
  }, [flash])

  useEffect(() => {
    load()
    api.get('/departments').then(({ data }) => setDepts(data)).catch(() => {})
    const poll = setInterval(load, POLL_MS)
    const t = setInterval(() => setTick((n) => n + 1), 1000) // waking dots, "last check"
    return () => { clearInterval(poll); clearInterval(t) }
  }, [load])

  useEffect(() => {
    if (menu === null) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu])

  const replace = (k) => setKiosks((all) => all.map((x) => (x.id === k.id ? k : x)))

  // ---------- actions ----------
  const wake = (k) => {
    if (!k.mac) {
      setDrawer({ id: k.id, tab: 'pc' })
      return flash('Add the MAC address to use Wake', 'error')
    }
    setConfirm({
      icon: 'power_settings_new', title: `Wake ${k.name}?`, body: 'The PC will start and open the kiosk (about 2–3 minutes).', label: 'Send wake signal',
      run: async () => {
        try {
          const { data } = await api.post(`/displays/${k.id}/wake`)
          replace(data)
          flash(`Wake signal sent to ${k.name}`)
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  const wakeAll = () => {
    const offs = (kiosks || []).filter((k) => GROUPS.Offline.includes(k.status))
    if (!offs.length) return flash('All kiosks are already on')
    const ok = offs.filter((k) => k.mac)
    if (!ok.length) return flash('None of the offline kiosks has a MAC address yet', 'error')
    setConfirm({
      icon: 'power_settings_new', title: `Wake ${ok.length} offline kiosk${ok.length === 1 ? '' : 's'}?`,
      body: `${ok.map((k) => k.name).join(', ')} will start and open the kiosk (about 2–3 minutes).${ok.length < offs.length ? ' Kiosks without a MAC address are skipped.' : ''}`,
      label: 'Send wake signal',
      run: async () => {
        try {
          const { data } = await api.post('/displays/wake-offline', null, { params: { kind: 'kiosk' } })
          flash(`Wake signal sent to ${data.woken.length} kiosk${data.woken.length === 1 ? '' : 's'}`)
          load()
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  const command = async (k, action) => {
    if (!LIVE.includes(k.status)) return flash(`${k.name} is offline`, 'error')
    try {
      await api.post(`/displays/${k.id}/command`, { action })
      flash(action === 'reload' ? `${k.name} reloaded` : `Identifying ${k.name}…`)
    } catch (err) { flash(errorMessage(err), 'error') }
  }

  const remote = (k) => {
    if (!k.mesh_url) return flash('Add a MeshCentral device link in PC & remote first', 'error')
    if (!LIVE.includes(k.status)) return flash(`${k.name} is offline`, 'error')
    window.open(k.mesh_url, '_blank', 'noopener')
  }

  // Restart / shut down run through the MeshCentral agent on the PC.
  const power = (k, kind) => {
    setMenu(null)
    if (!LIVE.includes(k.status)) return flash(`${k.name} is offline`, 'error')
    if (!k.mesh_url) return flash('Restart and shut down use MeshCentral. Add the device link in PC & remote first.', 'error')
    const restart = kind === 'restart'
    setConfirm({
      danger: true, icon: restart ? 'restart_alt' : 'power_settings_new',
      title: `${restart ? 'Restart' : 'Shut down'} ${k.name}?`,
      body: restart
        ? 'The kiosk screen goes blank while the PC restarts; it reopens in about 1–2 minutes. This opens the PC in MeshCentral — use its Power menu to restart.'
        : `The kiosk stays off until the PC is turned on again. Wake on LAN must work to bring it back remotely${k.checklist.wol && k.mac ? '.' : ' — it isn’t set up on this PC yet.'} This opens the PC in MeshCentral — use its Power menu.`,
      label: 'Open MeshCentral',
      run: () => window.open(k.mesh_url, '_blank', 'noopener'),
    })
  }

  const remove = (k) => {
    setMenu(null)
    setConfirm({
      danger: true, icon: 'delete', title: `Remove ${k.name}?`,
      body: 'The kiosk goes back to the pairing screen. Its settings and activity are deleted. Tickets it issued are kept.',
      label: 'Remove kiosk',
      run: async () => {
        try {
          await api.delete(`/displays/${k.id}`)
          setKiosks((all) => all.filter((x) => x.id !== k.id))
          flash(`${k.name} removed`)
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  if (!kiosks) return <Skeleton variant="cards" label="Loading kiosks…" />

  const cnt = (f) => kiosks.filter((k) => inGroup(k, f)).length
  const secs = Math.round((Date.now() - lastCheck.current) / 1000)
  const list = kiosks.filter((k) => inGroup(k, filter))
  const open = drawer && kiosks.find((k) => k.id === drawer.id)

  return (
    <div className="displays">
      <div className="d-kpis">
        {[
          ['Online', `${cnt('Online')} of ${kiosks.length}`, 'point_of_sale', '#E4F6EC', '#137A48'],
          ['Offline', cnt('Offline'), 'tv_off', '#EEF2F7', '#4A5A72'],
          ['Needs attention', cnt('Attention'), 'warning', '#FFF1D6', '#8A5A00'],
          ['Last check', secs < 3 ? 'just now' : `${secs}s ago`, 'update', '#EAF1FC', '#1E63D6'],
        ].map(([label, value, icon, bg, fg]) => (
          <div className="d-kpi" key={label}>
            <div className="d-kpi-icon" style={{ background: bg, color: fg }}><Icon name={icon} /></div>
            <div><span>{label}</span><b>{value}</b></div>
          </div>
        ))}
      </div>

      <div className="d-toolbar">
        <div className="d-filters">
          {FILTERS.map((f) => (
            <button type="button" key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f}<span>{f === 'All' ? kiosks.length : cnt(f)}</span>
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn-outline d-btn" onClick={wakeAll}><Icon name="power_settings_new" />Wake all offline</button>
        <button type="button" className="btn-primary btn-add" onClick={() => setAdding(true)}><Icon name="add_to_queue" />Add kiosk</button>
      </div>

      {kiosks.length === 0 && (
        <div className="d-empty">
          <div className="d-empty-icon"><Icon name="point_of_sale" /></div>
          <b>No kiosks yet</b>
          <span>Run start-kiosk.bat pair on the kiosk PC, then enter the pairing code it shows.</span>
          <button type="button" className="btn-primary btn-add" onClick={() => setAdding(true)}><Icon name="add_to_queue" />Add kiosk</button>
        </div>
      )}
      {kiosks.length > 0 && list.length === 0 && <div className="d-nomatch">No kiosks match this filter.</div>}

      <div className="d-grid">
        {list.map((k) => {
          const st = statusInfo(k)
          const live = LIVE.includes(k.status)
          const warn = k.status === 'failed'
            ? { cls: 'red', icon: 'error', text: 'Didn’t wake up — check WoL setup.', link: 'Open setup checklist' }
            : k.status === 'stale'
              ? { cls: 'amber', icon: 'sync_problem', text: 'No heartbeat for 30 seconds. The kiosk may be frozen.' }
              : WARN[k.attention[0]] || null
          const printing = k.kiosk_settings.print
            ? (k.last_print_at ? `Last printed ${relTime(k.last_print_at)}` : 'Nothing printed yet')
            : 'Printing off'
          return (
            <div className="d-card" key={k.id}>
              <button type="button" className="d-card-pv" title="Open kiosk settings" onClick={() => setDrawer({ id: k.id, tab: 'kiosk' })}>
                <KioskPreview k={k} depts={depts} />
              </button>
              <div className="d-card-body">
                <div className="d-card-top">
                  <button type="button" className="d-card-name" onClick={() => setDrawer({ id: k.id, tab: 'kiosk' })}><b>{k.name}</b><span>{k.location || '—'}</span></button>
                  <span className="st-pill" style={{ background: st.bg, color: st.fg }}>
                    <i style={{ background: st.dot }} />{st.label}{k.status === 'waking' && <em>{'.'.repeat((tick % 3) + 1)}</em>}
                  </span>
                </div>
                <div className="d-chips">{deptNames(k.departments, depts).map((n) => <span key={n}>{n}</span>)}</div>
                {warn && (
                  <div className={`d-warn ${warn.cls}`}>
                    <Icon name={warn.icon} />
                    <span>{warn.text}{warn.link && <button type="button" onClick={() => setDrawer({ id: k.id, tab: 'pc', checklist: true })}>{warn.link}</button>}</span>
                  </div>
                )}
                <div className="d-meta">
                  <span><Icon name="lan" />{[k.ip, k.hostname].filter(Boolean).join(' · ') || 'No IP yet'}</span>
                  <span><Icon name="receipt_long" />{k.tickets_today} ticket{k.tickets_today === 1 ? '' : 's'} today</span>
                  <span><Icon name={k.kiosk_settings.print ? 'print' : 'print_disabled'} />{printing}</span>
                  <span><Icon name="schedule" />{live ? `Up ${uptime(k.uptime_sec)}` : `Last seen ${relTime(k.last_seen_at)}`}</span>
                  {autoWakeLabel(k) && <span><Icon name="alarm" />{autoWakeLabel(k)}</span>}
                  {autoShutdownLabel(k) && <span><Icon name="bedtime" />{autoShutdownLabel(k)}</span>}
                </div>
                {['offline', 'failed'].includes(k.status) && (
                  <button type="button" className="btn-primary d-wake" onClick={() => wake(k)}><Icon name="power_settings_new" />Wake</button>
                )}
                <div className="d-actions">
                  <button type="button" className={live ? '' : 'dim'} title="Reload the kiosk page" onClick={() => command(k, 'reload')}><Icon name="refresh" />Reload</button>
                  <button type="button" className={live ? '' : 'dim'} title="Show this kiosk's name on its screen for 10 seconds" onClick={() => command(k, 'identify')}><Icon name="center_focus_strong" />Identify</button>
                  <button type="button" className={k.mesh_url && live ? '' : 'dim'} onClick={() => remote(k)}
                    title={k.mesh_url ? 'Opens MeshCentral in a new tab. You see the same screen — the kiosk keeps running.' : 'No MeshCentral link set. Add one in Edit → PC & remote.'}>
                    <Icon name="desktop_windows" />Remote
                  </button>
                  <button type="button" className="d-more" title="More actions" onClick={() => setMenu(menu === k.id ? null : k.id)}><Icon name="more_vert" /></button>
                  {menu === k.id && (
                    <>
                      <div className="d-menu-scrim" onClick={() => setMenu(null)} />
                      <div className="d-menu">
                        <button type="button" onClick={() => { setMenu(null); setDrawer({ id: k.id, tab: 'kiosk' }) }}><Icon name="edit" />Edit</button>
                        <button type="button" onClick={() => power(k, 'restart')}><Icon name="restart_alt" />Restart PC</button>
                        <button type="button" onClick={() => power(k, 'shutdown')}><Icon name="power_settings_new" />Shut down PC</button>
                        <button type="button" className="danger" onClick={() => remove(k)}><Icon name="delete" />Remove</button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {open && (
        <KioskDrawer
          key={open.id}
          kiosk={open}
          depts={depts}
          initialTab={drawer.tab}
          checklistOpen={!!drawer.checklist}
          confirm={setConfirm}
          onClose={() => setDrawer(null)}
          onSaved={(k) => { replace(k); setDrawer(null); flash('Settings saved. The kiosk updates within a few seconds.') }}
          onPaired={(k) => { replace(k); flash(`${k.name} paired again. The kiosk switches over within a few seconds.`) }}
        />
      )}
      {adding && (
        <AddDisplayModal
          kind="kiosk"
          depts={depts}
          onClose={() => setAdding(false)}
          onAdded={(k) => { setKiosks((all) => [...all, k]); setAdding(false); setFilter('All'); flash(`${k.name} added`) }}
        />
      )}
      {confirm && <ConfirmModal confirm={confirm} onClose={() => setConfirm(null)} />}
    </div>
  )
}
