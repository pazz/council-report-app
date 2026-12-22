import { Icon } from './Icon'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'

const CLOSE_MS = 200 // as .dialog.closing in app.css
const FAR = 120 // px dragged down that close the sheet
const FAST = 0.11 // px per ms: a flick closes it too

// A native modal <dialog>, open while mounted, drawn as a sheet that slides up from the bottom. It
// closes with the cross, a tap beside it, Escape, or a drag or flick down on its header.
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const drag = useRef<{ id: number; y: number; at: number; by: number }>(null)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    if (!closing) return
    const t = setTimeout(onClose, CLOSE_MS)
    return () => clearTimeout(t)
    // Once closing has begun, a new onClose from a re-render must not start the wait again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing])

  const move = (by?: number) => {
    const d = ref.current!
    d.style.transition = by === undefined ? '' : 'none'
    // Upwards it gives a little and resists, instead of stopping dead.
    d.style.transform = by === undefined ? '' : `translateY(${by > 0 ? by : -Math.sqrt(-by)}px)`
  }
  const start = (e: PointerEvent) => {
    if (drag.current || (e.target as Element).closest('button')) return
    drag.current = { id: e.pointerId, y: e.clientY, at: e.timeStamp, by: 0 }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const follow = (e: PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return
    drag.current.by = e.clientY - drag.current.y
    move(drag.current.by)
  }
  const drop = (e: PointerEvent) => {
    const d = drag.current
    if (d?.id !== e.pointerId) return
    drag.current = null
    move()
    if (e.type === 'pointerup' && (d.by > FAR || (d.by > 10 && d.by / (e.timeStamp - d.at) > FAST))) setClosing(true)
  }

  return (
    <dialog
      ref={ref}
      className={'dialog' + (closing ? ' closing' : '')}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return // a file picker inside also "cancels"
        e.preventDefault()
        setClosing(true)
      }}
      onClick={(e) => e.target === e.currentTarget && setClosing(true)}
      // A close event can arrive late, after React (in development) has closed and reopened the dialog.
      onClose={(e) => e.target === e.currentTarget && !e.currentTarget.open && onClose()}
    >
      <div className="sheet">
        <header onPointerDown={start} onPointerMove={follow} onPointerUp={drop} onPointerCancel={drop}>
          <h2>{title}</h2>
          <button type="button" className="round" aria-label="Close" onClick={() => setClosing(true)}>
            <Icon name="x" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
