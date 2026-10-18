import { useEffect, useRef } from 'react'
import api from '../api'
import { createFlow } from '../flow/scene'
import '../flow/flow.css'

// This PC's choices (a TV keeps them after a reload): which departments, and their left-to-right order.
const PICK_KEY = 'mwc-flow-depts'
const ORDER_KEY = 'mwc-flow-order'
const ACTIVITY_KEY = 'mwc-flow-activity' // '1' = Activity panel open

const read = (key) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return Array.isArray(v) ? v : null } catch { return null } }
const write = (key, v) => { try { v ? localStorage.setItem(key, JSON.stringify(v)) : localStorage.removeItem(key) } catch { /* private mode: not remembered */ } }

/**
 * /flow — live patient flow (public, no login, like /board). The scene engine in flow/scene.js
 * owns the DOM inside the root div; React only mounts and unmounts it.
 * Departments and their order: the header picker, remembered on this PC. ?dept=CSH,INF,LAB in the
 * address means "these, in this order" and wins on load; the picker keeps the address in step.
 */
export default function FlowPage() {
  const root = useRef(null)

  useEffect(() => {
    document.title = 'MEDQ Patient Flow'
    const fromUrl = new URLSearchParams(window.location.search).get('dept')
    const urlList = fromUrl && fromUrl.toUpperCase() !== 'ALL' ? fromUrl.split(/[\s,]+/).filter(Boolean) : null
    const selected = fromUrl ? urlList : read(PICK_KEY)
    const order = fromUrl ? urlList : read(ORDER_KEY)

    return createFlow(root.current, {
      load: () => api.get('/flow').then((r) => r.data),
      selected,
      order,
      activityOpen: (() => { try { return localStorage.getItem(ACTIVITY_KEY) === '1' } catch { return false } })(),
      onActivity: (open) => { try { open ? localStorage.setItem(ACTIVITY_KEY, '1') : localStorage.removeItem(ACTIVITY_KEY) } catch { /* not remembered */ } },
      onChange: ({ shown, order }) => {
        write(PICK_KEY, shown)
        write(ORDER_KEY, order)
        const q = new URLSearchParams(window.location.search)
        q.delete('dept')
        const rest = q.toString()
        // Plain commas (?dept=CSH,INF), easier to read and type than %2C.
        const search = [shown ? `dept=${shown.join(',')}` : '', rest].filter(Boolean).join('&')
        window.history.replaceState(null, '', window.location.pathname + (search ? `?${search}` : ''))
      },
    })
  }, [])

  return <div className="flow" ref={root} />
}
