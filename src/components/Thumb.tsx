import { useObjectUrl } from '../lib/useObjectUrl'
import { plate } from '../lib/report'
import { whenLabel } from '../lib/when'
import type { Sighting } from '../types'
import { Icon } from './Icon'
import { Plate } from './Plate'

// A photo tile: a tap selects it, and a separate info button opens the details.
export function Thumb({ s, selected, onSelect, onOpen }: { s: Sighting; selected: boolean; onSelect: () => void; onOpen?: () => void }) {
  const label = whenLabel(new Date(s.takenAt))
  return (
    <div className={'tile' + (selected ? ' selected' : '')}>
      <button
        type="button"
        className="tile-main"
        aria-pressed={selected}
        aria-label={['Select', label, plate(s.reg)].filter(Boolean).join(' ')}
        onClick={onSelect}
      >
        <Photo s={s} />
        <span className="tick" aria-hidden="true">
          <Icon name="check" />
        </span>
        <span className="caption">
          <Plate reg={s.reg} />
          <span className="muted">{label}</span>
        </span>
      </button>
      {onOpen && (
        <button type="button" className="tile-info" aria-label={`Open photo ${label}`} onClick={onOpen}>
          <Icon name="info" />
        </button>
      )}
    </div>
  )
}

// Only the picture; its place is kept while it loads.
export function Photo({ s }: { s: Sighting }) {
  const url = useObjectUrl(s.photo)
  return url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="photo-space" />
}
