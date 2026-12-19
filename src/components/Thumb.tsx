import { useObjectUrl } from '../lib/useObjectUrl'
import { hhmm } from '../lib/report'
import type { Sighting } from '../types'
import { Icon } from './Icon'

// A photo tile. Where photos can be selected, the whole picture toggles the selection and a
// separate info button opens the details; otherwise a tap on the picture opens them.
export function Thumb({ s, selected, onSelect, onOpen }: { s: Sighting; selected?: boolean; onSelect?: () => void; onOpen?: () => void }) {
  const url = useObjectUrl(s.photo)
  const t = new Date(s.takenAt)
  const label = `${t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${hhmm(t)}`
  const img = url && <img src={url} alt="" loading="lazy" decoding="async" />
  return (
    <div className={'thumb' + (selected ? ' selected' : '') + (s.reportedAt.length ? ' reported' : '')}>
      {onSelect ? (
        <button type="button" className="thumb-img" aria-pressed={!!selected} aria-label={`Select ${label}`} onClick={onSelect}>
          {img}
          <span className="tick" aria-hidden="true">
            <Icon name="check" />
          </span>
        </button>
      ) : (
        <button type="button" className="thumb-img" aria-label={`Open sighting ${label}`} onClick={onOpen}>
          {img}
        </button>
      )}
      <div className="thumb-foot">
        <span className="thumb-label">
          {label}
          {s.reg ? ` · ${s.reg.toUpperCase()}` : ''}
        </span>
        {onSelect && onOpen && (
          <button type="button" className="thumb-info" aria-label={`Open sighting ${label}`} onClick={onOpen}>
            <Icon name="info" />
          </button>
        )}
      </div>
    </div>
  )
}
