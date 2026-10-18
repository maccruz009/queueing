import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import api, { errorMessage } from '../api'
import { Icon, Skeleton } from '../components/ui'
import AddDisplayModal from '../components/displays/AddDisplayModal'
import BoardPreview from '../components/displays/BoardPreview'
import ConfirmModal from '../components/displays/ConfirmModal'
import DisplayDrawer from '../components/displays/DisplayDrawer'
import { GROUPS, LIVE, autoShutdownLabel, autoWakeLabel, deptNames, relTime, statusInfo, uptime } from '../components/displays/util'
import { timeOf } from '../format'
import MediaTab from './MediaTab'
import '../displays.css'

const POLL_MS = 5000
const FILTERS = ['All', 'Online', 'Offline', 'Attention']

export default function DisplaysPage() {
  const { flash } = useOutletContext()
  const [tab, setTab] = useState('displays')
  const [displays, setDisplays] = useState(null)
  const [depts, setDepts] = useState([])
  const [playlists, setPlaylists] = useState([])
  const [filter, setFilter] = useState('All')
  const [menu, setMenu] = useState(null)
  const [drawer, setDrawer] = useState(null) // { id, tab, checklist }
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [tick, setTick] = useState(0)
  const lastCheck = useRef(0)
  const callSeen = useRef({}) // id → { call, at }: blink a card's preview for a few seconds after a new call

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/displays')
      setDisplays(data)
      lastCheck.current = Date.now()
      for (const d of data) {
        const prev = callSeen.current[d.id]
        if (!prev) callSeen.current[d.id] = { call: d.current_call, at: 0 }
        else if (prev.call !== d.current_call) callSeen.current[d.id] = { call: d.current_call, at: Date.now() }
      }
    } catch (err) {
      if (err.response?.status !== 401) flash(errorMessage(err), 'error')
    }
  }, [flash])

  const loadPlaylists = useCallback(async () => {
    try {
      const { data } = await api.get('/playlists')
      setPlaylists(data)
    } catch { /* shown when used */ }
  }, [])

  useEffect(() => {
    load()
    loadPlaylists()
    api.get('/departments').then(({ data }) => setDepts(data)).catch(() => {})
    const poll = setInterval(load, POLL_MS)
    const t = setInterval(() => setTick((n) => n + 1), 1000) // waking dots, flashing preview, "last check"
    return () => { clearInterval(poll); clearInterval(t) }
  }, [load, loadPlaylists])

  useEffect(() => {
    if (menu === null) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu])

  const replace = (d) => setDisplays((all) => all.map((x) => (x.id === d.id ? d : x)))

  // ---------- actions ----------
  const wake = (d) => {
    if (!d.mac) {
      setDrawer({ id: d.id, tab: 'pc' })
      return flash('Add the MAC address to use Wake', 'error')
    }
    setConfirm({
      icon: 'power_settings_new', title: `Wake ${d.name}?`, body: 'The PC will start and open the board (about 2–3 minutes).', label: 'Send wake signal',
      run: async () => {
        try {
          const { data } = await api.post(`/displays/${d.id}/wake`)
          replace(data)
          flash(`Wake signal sent to ${d.name}`)
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  const wakeAll = () => {
    const offs = (displays || []).filter((d) => GROUPS.Offline.includes(d.status))
    if (!offs.length) return flash('All displays are already on')
    const ok = offs.filter((d) => d.mac)
    if (!ok.length) return flash('None of the offline displays has a MAC address yet', 'error')
    setConfirm({
      icon: 'power_settings_new', title: `Wake ${ok.length} offline display${ok.length === 1 ? '' : 's'}?`,
      body: `${ok.map((d) => d.name).join(', ')} will start and open the board (about 2–3 minutes).${ok.length < offs.length ? ' Displays without a MAC address are skipped.' : ''}`,
      label: 'Send wake signal',
      run: async () => {
        try {
          const { data } = await api.post('/displays/wake-offline')
          flash(`Wake signal sent to ${data.woken.length} display${data.woken.length === 1 ? '' : 's'}`)
          load()
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  const command = async (d, action) => {
    if (!LIVE.includes(d.status)) return flash(`${d.name} is offline`, 'error')
    try {
      await api.post(`/displays/${d.id}/command`, { action })
      flash(action === 'reload' ? `${d.name} reloaded` : `Identifying ${d.name}…`)
    } catch (err) { flash(errorMessage(err), 'error') }
  }

  const remote = (d) => {
    if (!d.mesh_url) return flash('Add a MeshCentral device link in PC & remote first', 'error')
    if (!LIVE.includes(d.status)) return flash(`${d.name} is offline`, 'error')
    window.open(d.mesh_url, '_blank', 'noopener')
  }

  // Restart / shut down run through the MeshCentral agent on the PC, so these
  // open the device's MeshCentral page, where the power actions are.
  const power = (d, kind) => {
    setMenu(null)
    if (!LIVE.includes(d.status)) return flash(`${d.name} is offline`, 'error')
    if (!d.mesh_url) return flash('Restart and shut down use MeshCentral. Add the device link in PC & remote first.', 'error')
    const restart = kind === 'restart'
    setConfirm({
      danger: true, icon: restart ? 'restart_alt' : 'power_settings_new',
      title: `${restart ? 'Restart' : 'Shut down'} ${d.name}?`,
      body: restart
        ? 'The TV goes blank while the PC restarts; the board reopens in about 1–2 minutes. This opens the PC in MeshCentral — use its Power menu to restart.'
        : `The TV stays dark until the PC is turned on again. Wake on LAN must work to bring it back remotely${d.checklist.wol && d.mac ? '.' : ' — it isn’t set up on this PC yet.'} This opens the PC in MeshCentral — use its Power menu.`,
      label: 'Open MeshCentral',
      run: () => window.open(d.mesh_url, '_blank', 'noopener'),
    })
  }

  const remove = (d) => {
    setMenu(null)
    setConfirm({
      danger: true, icon: 'delete', title: `Remove ${d.name}?`,
      body: 'The board on this TV goes back to the pairing screen. Its settings and activity are deleted.',
      label: 'Remove display',
      run: async () => {
        try {
          await api.delete(`/displays/${d.id}`)
          setDisplays((all) => all.filter((x) => x.id !== d.id))
          flash(`${d.name} removed`)
        } catch (err) { flash(errorMessage(err), 'error') }
      },
    })
  }

  if (!displays) return <Skeleton variant="cards" label="Loading displays…" />

  const cnt = (arr) => displays.filter((d) => arr.includes(d.status)).length
  const secs = Math.round((Date.now() - lastCheck.current) / 1000)
  const list = displays.filter((d) => filter === 'All' || GROUPS[filter].includes(d.status))
  const clock = timeOf(new Date())
  const open = drawer && displays.find((d) => d.id === drawer.id)

  return (
    <div className="displays">
      <div className="d-tabs">
        {[['displays', 'Displays', 'tv'], ['media', 'Playlists & media', 'perm_media']].map(([id, label, icon]) => (
          <button type="button" key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}><Icon name={icon} />{label}</button>
        ))}
      </div>

      {tab === 'displays' && (
        <>
          <div className="d-kpis">
            {[
              ['Online', `${cnt(GROUPS.Online)} of ${displays.length}`, 'tv', '#E4F6EC', '#137A48'],
              ['Offline', cnt(GROUPS.Offline), 'tv_off', '#EEF2F7', '#4A5A72'],
              ['Needs attention', cnt(GROUPS.Attention), 'warning', '#FFF1D6', '#8A5A00'],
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
                  {f}<span>{f === 'All' ? displays.length : cnt(GROUPS[f])}</span>
                </button>
              ))}
            </div>
            <div style={{ flex: 1 }} />
            <button type="button" className="btn-outline d-btn" onClick={wakeAll}><Icon name="power_settings_new" />Wake all offline</button>
            <button type="button" className="btn-primary btn-add" onClick={() => setAdding(true)}><Icon name="add_to_queue" />Add display</button>
          </div>

          {displays.length === 0 && (
            <div className="d-empty">
              <div className="d-empty-icon"><Icon name="tv" /></div>
              <b>No displays yet</b>
              <span>Open the Display Board on a TV's PC, then enter the pairing code it shows.</span>
              <button type="button" className="btn-primary btn-add" onClick={() => setAdding(true)}><Icon name="add_to_queue" />Add display</button>
            </div>
          )}
          {displays.length > 0 && list.length === 0 && <div className="d-nomatch">No displays match this filter.</div>}

          <div className="d-grid">
            {list.map((d) => {
              const st = statusInfo(d)
              const live = LIVE.includes(d.status)
              const pl = playlists.find((p) => p.id === d.playlist_id)
              const warn = d.status === 'no-sound'
                ? { cls: 'amber', icon: 'volume_off', text: 'No voice announcements. “Start with sound” wasn’t pressed after the PC restarted.', link: 'Check PC setup' }
                : d.status === 'failed'
                  ? { cls: 'red', icon: 'error', text: 'Didn’t wake up — check WoL setup.', link: 'Open setup checklist' }
                  : d.status === 'stale'
                    ? { cls: 'amber', icon: 'sync_problem', text: 'No heartbeat for 30 seconds. The board may be frozen.' }
                    : null
              return (
                <div className="d-card" key={d.id}>
                  <button type="button" className="d-card-pv" title="Open display settings" onClick={() => setDrawer({ id: d.id, tab: 'board' })}>
                    <BoardPreview d={d} depts={depts} clock={clock} flash={live && Date.now() - (callSeen.current[d.id]?.at || 0) < 4500 && tick % 2 === 0} />
                  </button>
                  <div className="d-card-body">
                    <div className="d-card-top">
                      <button type="button" className="d-card-name" onClick={() => setDrawer({ id: d.id, tab: 'board' })}><b>{d.name}</b><span>{d.location || '—'}</span></button>
                      <span className="st-pill" style={{ background: st.bg, color: st.fg }}>
                        <i style={{ background: st.dot }} />{st.label}{d.status === 'waking' && <em>{'.'.repeat((tick % 3) + 1)}</em>}
                      </span>
                    </div>
                    <div className="d-chips">{deptNames(d.departments, depts).map((n) => <span key={n}>{n}</span>)}</div>
                    {warn && (
                      <div className={`d-warn ${warn.cls}`}>
                        <Icon name={warn.icon} />
                        <span>{warn.text}{warn.link && <button type="button" onClick={() => setDrawer({ id: d.id, tab: 'pc', checklist: true })}>{warn.link}</button>}</span>
                      </div>
                    )}
                    <div className="d-meta">
                      <span><Icon name="lan" />{[d.ip, d.hostname].filter(Boolean).join(' · ') || 'No IP yet'}</span>
                      <span><Icon name="record_voice_over" />{d.voice_name || 'Voice not reported yet'}</span>
                      <span><Icon name="playlist_play" />{d.show_ads ? (pl ? pl.name : 'No playlist') : 'Ads off'}</span>
                      <span><Icon name="schedule" />{live ? `Up ${uptime(d.uptime_sec)}` : `Last seen ${relTime(d.last_seen_at)}`}</span>
                      {autoWakeLabel(d) && <span><Icon name="alarm" />{autoWakeLabel(d)}</span>}
                      {autoShutdownLabel(d) && <span><Icon name="bedtime" />{autoShutdownLabel(d)}</span>}
                    </div>
                    {['offline', 'failed'].includes(d.status) && (
                      <button type="button" className="btn-primary d-wake" onClick={() => wake(d)}><Icon name="power_settings_new" />Wake</button>
                    )}
                    <div className="d-actions">
                      <button type="button" className={live ? '' : 'dim'} title="Reload the board on this TV" onClick={() => command(d, 'reload')}><Icon name="refresh" />Reload</button>
                      <button type="button" className={live ? '' : 'dim'} title="Show this TV's name on its screen for 10 seconds" onClick={() => command(d, 'identify')}><Icon name="center_focus_strong" />Identify</button>
                      <button type="button" className={d.mesh_url && live ? '' : 'dim'} onClick={() => remote(d)}
                        title={d.mesh_url ? 'Opens MeshCentral in a new tab. You see the same screen — the TV stays logged in and keeps showing the board.' : 'No MeshCentral link set. Add one in Edit → PC & remote.'}>
                        <Icon name="desktop_windows" />Remote
                      </button>
                      <button type="button" className="d-more" title="More actions" onClick={() => setMenu(menu === d.id ? null : d.id)}><Icon name="more_vert" /></button>
                      {menu === d.id && (
                        <>
                          <div className="d-menu-scrim" onClick={() => setMenu(null)} />
                          <div className="d-menu">
                            <button type="button" onClick={() => { setMenu(null); setDrawer({ id: d.id, tab: 'board' }) }}><Icon name="edit" />Edit</button>
                            <button type="button" onClick={() => power(d, 'restart')}><Icon name="restart_alt" />Restart PC</button>
                            <button type="button" onClick={() => power(d, 'shutdown')}><Icon name="power_settings_new" />Shut down PC</button>
                            <button type="button" className="danger" onClick={() => remove(d)}><Icon name="delete" />Remove</button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {tab === 'media' && (
        <MediaTab flash={flash} confirm={setConfirm} playlists={playlists} setPlaylists={setPlaylists} displays={displays} reloadPlaylists={loadPlaylists} />
      )}

      {open && (
        <DisplayDrawer
          key={open.id}
          display={open}
          depts={depts}
          playlists={playlists}
          initialTab={drawer.tab}
          checklistOpen={!!drawer.checklist}
          clock={clock}
          confirm={setConfirm}
          onClose={() => setDrawer(null)}
          onSaved={(d) => { replace(d); setDrawer(null); flash('Settings saved. The board updates within a few seconds.') }}
          onPaired={(d) => { replace(d); flash(`${d.name} paired again. The TV shows the board within a few seconds.`) }}
        />
      )}
      {adding && (
        <AddDisplayModal
          depts={depts}
          onClose={() => setAdding(false)}
          onAdded={(d) => { setDisplays((all) => [...all, d]); setAdding(false); setFilter('All'); flash(`${d.name} added`) }}
        />
      )}
      {confirm && <ConfirmModal confirm={confirm} onClose={() => setConfirm(null)} />}
    </div>
  )
}
