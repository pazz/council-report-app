import { useObjectUrl } from '../lib/useObjectUrl'
import { hhmm } from '../lib/report'
import type { Sighting } from '../types'

// A photo tile; the checkbox selects it, a tap on the picture opens it.
export function Thumb({ s, selected, onSelect, onOpen }: { s: Sighting; selected?: boolean; onSelect?: () => void; onOpen?: () => void }) {
  const url = useObjectUrl(s.photo)
  const t = new Date(s.takenAt)
  const label = `${t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${hhmm(t)}`
  return (
    <div className={'thumb' + (selected ? ' selected' : '') + (s.reportedAt.length ? ' reported' : '')}>
      <button type="button" className="thumb-img" onClick={onOpen} aria-label={`Open sighting ${label}`}>
        <img src={url} alt="" />
      </button>
      <span className="thumb-label">
        {label}
        {s.reg ? ` · ${s.reg.toUpperCase()}` : ''}
        {s.reportedAt.length ? ' · reported' : ''}
      </span>
      {onSelect && <input type="checkbox" checked={!!selected} onChange={onSelect} aria-label={`Select ${label}`} />}
    </div>
  )
}
