import { plate } from '../lib/report'

// A registration, drawn as a rear number plate so that it stands out in lists of photos.
export function Plate({ reg }: { reg?: string }) {
  const text = plate(reg)
  return text ? <span className="plate">{text}</span> : <span className="muted">No plate yet</span>
}

// The same as a field: an outline while empty.
export function PlateInput({ reg, onChange }: { reg?: string; onChange: (reg: string) => void }) {
  return (
    <input
      className="plate"
      aria-label="Registration"
      placeholder="Add plate"
      defaultValue={reg ?? ''}
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
