import { Icon } from '../ui'
import PowerOverlay from './PowerOverlay'
import { LIVE, deptNames } from './util'

/**
 * A 16:9 miniature of what the TV shows (sizes in container-query units so it
 * scales with the card). `flash` blinks the Now Calling card like the real board.
 */
export default function BoardPreview({ d, depts, flash = false, clock }) {
  const st = d.status
  const live = LIVE.includes(st)
  const [no, win] = (d.current_call || '— → —').split(' → ')
  const title = d.departments === 'ALL' ? 'Queue Board · All departments' : (deptNames(d.departments, depts).join(' · ') || 'No department selected')

  return (
    <div className="pv">
      {live && (
        <div className="pv-board" style={{ opacity: st === 'stale' ? 0.4 : 1 }}>
          <div className="pv-head"><img src="/logo.png" alt="" /><span>{title}</span><span>{clock}</span></div>
          <div className="pv-body" style={{ gridTemplateColumns: d.show_ads ? 'minmax(0,1fr) 40%' : 'minmax(0,1fr) 32%' }}>
            <div className="pv-col">
              <div className={`pv-hero${flash ? ' on' : ''}`}>
                <span className="pv-label">NOW CALLING</span>
                <span className="pv-no">{no}</span>
                <span className="pv-chip">{win || '—'}</span>
              </div>
              <div className="pv-tiles"><span /><span /><span /></div>
            </div>
            <div className="pv-col">
              {d.show_ads && <div className="pv-ad"><Icon name="movie" /></div>}
              <div className="pv-recent"><span /><span /><span /><span /><span /></div>
            </div>
          </div>
          <div className="pv-foot">
            <span>Priority lanes for Senior Citizens and PWD</span>
            {st === 'no-sound' && <span className="pv-soundoff">Sound off</span>}
          </div>
        </div>
      )}
      {st === 'stale' && (
        <div className="pv-center"><span className="pv-stale"><Icon name="sync_problem" />Not responding</span></div>
      )}
      {!live && <PowerOverlay d={d} offIcon="tv_off" opening="board" />}
    </div>
  )
}
