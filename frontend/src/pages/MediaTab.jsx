import { useCallback, useEffect, useRef, useState } from 'react'
import api, { errorMessage } from '../api'
import { plural } from '../format'
import { Icon, Modal, Skeleton } from '../components/ui'
import { fmtDur } from '../components/displays/util'
import { Toggle } from '../components/displays/DeviceParts'

const BIG_MB = 150
const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm'

/** 338034953 → "322.4 MB"; small images → "85 KB" instead of "0 MB". */
const fmtSize = (m) => (m.size_mb >= 1 ? `${m.size_mb} MB` : `${Math.max(1, Math.round((m.size_bytes ?? 0) / 1024))} KB`)

/** Read a video's duration in the browser before uploading it. */
function videoDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.preload = 'metadata'
    const done = (sec) => { URL.revokeObjectURL(url); resolve(sec) }
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? Math.round(v.duration) : null)
    v.onerror = () => done(null)
    setTimeout(() => done(null), 8000)
    v.src = url
  })
}

function Thumb({ m, small }) {
  if (m.type === 'image') return <div className="thumb" style={{ backgroundImage: `url("${m.url}")` }} />
  return (
    <div className="thumb video">
      {/* #t=1 shows a frame from 1 s in; preload=metadata keeps it light */}
      <video src={`${m.url}#t=1`} preload="metadata" muted playsInline />
      {!small && <span className="thumb-dur">{fmtDur(m.duration_sec)}</span>}
    </div>
  )
}

/** Upload progress rows (shared by the library and the "Add media" picker). */
function Uploads({ uploads }) {
  if (!uploads.length) return null
  return (
    <div className="ups">
      {uploads.map((u) => (
        <div className="up" key={u.id}>
          <div className={`up-ph ${u.type}`}><Icon name={u.type === 'video' ? 'movie' : 'image'} /></div>
          <div className="up-main">
            <span className="up-row">
              <b>{u.name}</b>
              <small className={u.state}>{u.state === 'done' ? 'Uploaded' : u.state === 'error' ? 'Failed' : `Uploading ${u.pct}%`}</small>
            </span>
            <div className="up-bar"><div className={u.state} style={{ width: `${u.state === 'error' ? 100 : u.pct}%` }} /></div>
            {u.error && <small className="dr-err">{u.error}</small>}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Admin → Displays → "Playlists & media": the playlists (with an "Add media" picker) on top,
 * the media library (upload, delete) below.
 */
export default function MediaTab({ flash, confirm, playlists, setPlaylists, displays, reloadPlaylists }) {
  const [media, setMedia] = useState(null)
  const [uploads, setUploads] = useState([])
  const [dz, setDz] = useState(false)
  const [selId, setSelId] = useState(null)
  const [dragFrom, setDragFrom] = useState(null)
  const [dragOver, setDragOver] = useState(null)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState([])
  const fileRef = useRef()

  const loadMedia = useCallback(async () => {
    try {
      const { data } = await api.get('/media')
      setMedia(data)
    } catch (err) {
      flash(errorMessage(err), 'error')
    }
  }, [flash])

  useEffect(() => { loadMedia() }, [loadMedia])
  useEffect(() => {
    if (!selId && playlists.length) setSelId(playlists[0].id)
  }, [playlists, selId])

  const mById = Object.fromEntries((media || []).map((m) => [m.id, m]))
  const pl = playlists.find((p) => p.id === selId)
  const loop = (p) => p.items.reduce((a, it) => { const m = mById[it.media_id]; return a + (!m ? 0 : m.type === 'video' ? (m.duration_sec || 0) : (it.seconds || 8)) }, 0)

  // ---------- upload ----------
  const upload = async (file) => {
    const id = `${Date.now()}-${file.name}`
    const type = file.type.startsWith('video') ? 'video' : 'image'
    setUploads((u) => [{ id, name: file.name, type, pct: 0, state: 'uploading' }, ...u].slice(0, 8))
    const setU = (patch) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...patch } : x)))
    try {
      const form = new FormData()
      form.append('file', file)
      if (type === 'video') {
        const sec = await videoDuration(file)
        if (sec != null) form.append('duration_sec', String(sec))
      }
      await api.post('/media', form, {
        timeout: 0,
        onUploadProgress: (e) => e.total && setU({ pct: Math.round((e.loaded / e.total) * 100) }),
      })
      setU({ pct: 100, state: 'done' })
      flash(`${file.name} uploaded`)
      loadMedia()
    } catch (err) {
      setU({ state: 'error', error: errorMessage(err) })
      flash(errorMessage(err), 'error')
    }
  }

  const handleFiles = (files) => {
    const ok = Array.from(files || []).filter((f) => /^(image|video)\//.test(f.type))
    if (!ok.length) return flash('Only images and videos can be uploaded', 'error')
    ok.forEach(upload)
  }

  const deleteMedia = (m) => {
    const run = async () => {
      try {
        await api.delete(`/media/${m.id}`)
        flash(`${m.name} deleted`)
        loadMedia()
        reloadPlaylists()
      } catch (err) {
        flash(errorMessage(err), 'error')
      }
    }
    if (!m.used_in) return run()
    confirm({
      danger: true, icon: 'delete', title: `Delete ${m.name}?`,
      body: `It’s used in ${m.used_in} playlist${m.used_in > 1 ? 's' : ''} and will be removed from ${m.used_in > 1 ? 'them' : 'it'}. TVs stop showing it on their next loop.`,
      label: 'Delete', run,
    })
  }

  // ---------- playlists (changes save immediately) ----------
  const savePlaylist = async (p, patch) => {
    const optimistic = { ...p, ...patch }
    setPlaylists((all) => all.map((x) => (x.id === p.id ? optimistic : x)))
    try {
      const { data } = await api.put(`/playlists/${p.id}`, patch)
      setPlaylists((all) => all.map((x) => (x.id === p.id ? data : x)))
      loadMedia() // "Used in n playlists" counts
    } catch (err) {
      flash(errorMessage(err), 'error')
      reloadPlaylists()
    }
  }
  const setItems = (items) => savePlaylist(pl, { items: items.map((i) => ({ media_id: i.media_id, seconds: i.seconds ?? null })) })

  const newPlaylist = async () => {
    try {
      const { data } = await api.post('/playlists', { name: 'New playlist' })
      setPlaylists((all) => [...all, data])
      setSelId(data.id)
    } catch (err) {
      flash(errorMessage(err), 'error')
    }
  }

  const drop = (to) => {
    const from = dragFrom
    setDragFrom(null)
    setDragOver(null)
    if (from == null || from === to) return
    const arr = pl.items.slice()
    const [x] = arr.splice(from, 1)
    arr.splice(to, 0, x)
    setItems(arr)
  }

  if (!media) return <Skeleton variant="split" label="Loading media…" />

  // Media not already in the selected playlist (the picker only offers these).
  const inList = new Set((pl?.items || []).map((it) => it.media_id))
  const available = media.filter((m) => !inList.has(m.id))
  const openPicker = () => { setPicked([]); setPicking(true) }
  const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const addPicked = () => {
    const add = picked.filter((id) => mById[id] && !inList.has(id))
    setItems([...pl.items, ...add.map((id) => ({ media_id: id, seconds: mById[id].type === 'image' ? 8 : null }))])
    flash(`${plural(add.length, 'item')} added to ${pl.name}`)
    setPicking(false)
  }
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files')
  const fileInput = <input ref={fileRef} type="file" multiple accept={ACCEPT} style={{ display: 'none' }} onChange={(e) => { handleFiles(e.target.files); e.target.value = '' }} />

  // ---------- Media library (below the playlists) ----------
  const library = (
    <div
      className={`card mt-library${dz ? ' dropping' : ''}`}
      onDragOver={(e) => { if (isFileDrag(e)) { e.preventDefault(); setDz(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDz(false) }}
      onDrop={(e) => { if (isFileDrag(e)) { e.preventDefault(); setDz(false); handleFiles(e.dataTransfer.files) } }}
    >
      <div className="mt-lib-head">
        <div className="mt-lib-title">
          <span className="card-title">Media library</span>
          <small>{plural(media.length, 'file')} · JPG, PNG, MP4 or WebM · 16:9 fills the ad area · you can also drop files here</small>
        </div>
        <button type="button" className="btn-primary mt-upload-btn" onClick={() => fileRef.current?.click()}><Icon name="upload" />Upload</button>
      </div>
      <Uploads uploads={uploads} />
      <div className="lib-grid">
        {media.map((m) => (
          <div className="lib-item" key={m.id}>
            <Thumb m={m} />
            <div className="lib-row">
              <div className="lib-text">
                <b title={m.name}>{m.name}</b>
                <small>{m.type === 'video' ? `Video · ${fmtDur(m.duration_sec)}` : 'Image'} · {fmtSize(m)}</small>
                <small className={m.used_in ? 'used' : 'unused'}>{m.used_in ? `Used in ${m.used_in} playlist${m.used_in > 1 ? 's' : ''}` : 'Not in any playlist'}</small>
              </div>
              <button type="button" className="icon-btn danger" title="Delete" onClick={() => deleteMedia(m)}><Icon name="delete" /></button>
            </div>
            {m.type === 'video' && m.size_mb >= BIG_MB && <span className="lib-big"><Icon name="warning" />{m.size_mb} MB · may load slowly on TVs</span>}
          </div>
        ))}
      </div>
      {media.length === 0 && <div className="empty-row" style={{ borderTop: 0 }}>No media yet. Click Upload, or drop images and videos here.</div>}
      {dz && <div className="mt-drop"><Icon name="cloud_upload" />Drop to upload</div>}
    </div>
  )

  // ---------- Playlists ----------
  const playlistsCard = (
    <div className="card pl-page">
      <div className="pl-page-grid">
        <div className="pl-col">
          <div className="mt-pl-head"><span className="card-title">Playlists</span><button type="button" className="chip-btn" onClick={newPlaylist}><Icon name="add" />New</button></div>
          <div className="pl-list">
            {playlists.map((p) => (
              <button type="button" key={p.id} className={`dept-item${p.id === selId ? ' on' : ''}`} onClick={() => setSelId(p.id)}>
                <div className="dept-item-icon"><Icon name="playlist_play" /></div>
                <div className="dept-item-text"><b>{p.name}</b><span>{plural(p.items.length, 'item')} · {fmtDur(loop(p))}</span></div>
              </button>
            ))}
            {playlists.length === 0 && <div className="pl-empty">No playlists yet. Click New to make one.</div>}
          </div>
        </div>

        {pl && (
          <div className="pl-edit" key={pl.id}>
            <label className="field"><span className="field-label">Playlist name</span>
              <input className="modal-input" defaultValue={pl.name} placeholder="e.g. Default lobby loop"
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== pl.name) savePlaylist(pl, { name: v }) }} /></label>
            <div className="pl-meta">
              <span className="pl-loop"><Icon name="timelapse" />{plural(pl.items.length, 'item')} · loop {fmtDur(loop(pl))}</span>
              <span className="pl-sep">|</span><span>Used by</span>
              {displays.filter((d) => d.playlist_id === pl.id).map((d) => <span key={d.id} className="pl-used">{d.name}</span>)}
              {!displays.some((d) => d.playlist_id === pl.id) && <span className="pl-none">no displays</span>}
            </div>
            <Toggle on={pl.sync_boards} title="Play in sync"
              sub={pl.sync_boards && !pl.sync_ready
                ? 'Not syncing: a video’s length is unknown. Upload that video again to fix it.'
                : 'Every TV on this playlist shows the same ad at the same moment'}
              onClick={() => savePlaylist(pl, { sync_boards: !pl.sync_boards })} />
            <div className="pl-items">
              {pl.items.map((it, i) => {
                const m = mById[it.media_id]
                if (!m) return null
                return (
                  <div
                    key={`${it.media_id}-${i}`}
                    className={`pl-item${dragOver === i ? ' over' : ''}`}
                    draggable
                    onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = 'move' }}
                    onDragOver={(e) => { e.preventDefault(); if (dragOver !== i) setDragOver(i) }}
                    onDrop={(e) => { e.preventDefault(); drop(i) }}
                    onDragEnd={() => { setDragFrom(null); setDragOver(null) }}
                  >
                    <span className="pl-pos">{i + 1}</span>
                    <Icon name="drag_indicator" className="pl-handle" />
                    <Thumb m={m} small />
                    <span className="pl-name"><b>{m.name}</b><small>{m.type === 'video' ? 'Video · plays to the end' : 'Image'}</small></span>
                    {m.type === 'image'
                      ? <span className="pl-sec"><input type="number" min="3" max="120" defaultValue={it.seconds || 8}
                          onBlur={(e) => { const v = Math.max(3, Math.min(120, Number(e.target.value) || 8)); e.target.value = v; if (v !== (it.seconds || 8)) setItems(pl.items.map((x, j) => (j === i ? { ...x, seconds: v } : x))) }} />sec</span>
                      : <span className="pl-dur">{fmtDur(m.duration_sec)}</span>}
                    <button type="button" className="icon-btn danger" title="Remove from playlist" onClick={() => setItems(pl.items.filter((_, j) => j !== i))}><Icon name="close" /></button>
                  </div>
                )
              })}
              {pl.items.length === 0 && <div className="pl-empty">This playlist is empty. Click “Add media” to choose what the TVs show.</div>}
            </div>
            <button type="button" className="btn-outline pl-add-btn" onClick={openPicker} disabled={!available.length && media.length > 0}
              title={!available.length && media.length > 0 ? 'Everything in the library is already in this playlist' : undefined}>
              <Icon name="add" />{!available.length && media.length > 0 ? 'All media is already in this playlist' : 'Add media'}
            </button>
          </div>
        )}
      </div>

      {picking && pl && (
        <Modal title={`Add to ${pl.name}`} subtitle="Pick one or more; they go to the end of the playlist (drag to reorder after)." onClose={() => setPicking(false)} className="picker">
          <div className="pk-bar">
            <span>{available.length ? `${plural(available.length, 'item')} not in this playlist yet` : media.length ? 'Everything in the library is already in this playlist.' : 'The library is empty.'}</span>
            <button type="button" className="btn-outline" onClick={() => fileRef.current?.click()}><Icon name="upload" />Upload new</button>
            </div>
          <Uploads uploads={uploads} />
          <div className="pk-grid">
            {available.map((m) => (
              <button type="button" key={m.id} className={`pk-item${picked.includes(m.id) ? ' on' : ''}`} onClick={() => togglePick(m.id)} aria-pressed={picked.includes(m.id)}>
                <Thumb m={m} />
                <span className="pk-check"><Icon name="check" /></span>
                <b title={m.name}>{m.name}</b>
                <small>{m.type === 'video' ? `Video · ${fmtDur(m.duration_sec)}` : 'Image'}</small>
              </button>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-cancel" onClick={() => setPicking(false)}>Cancel</button>
            <button type="button" className="btn-primary" onClick={addPicked} disabled={!picked.length}>{picked.length ? `Add ${plural(picked.length, 'item')}` : 'Add'}</button>
          </div>
        </Modal>
      )}
    </div>
  )

  return (
    <div className="media-tab">
      {playlistsCard}
      {library}
      {fileInput /* one hidden file input for both Upload buttons */}
    </div>
  )
}
