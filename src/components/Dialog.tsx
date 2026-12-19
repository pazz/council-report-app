import { Icon } from './Icon'
import { useEffect, useRef, type ReactNode } from 'react'

// A native modal <dialog>, open while mounted.
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'dialog' + (wide ? ' wide' : '')}
      aria-label={title}
      // A close event can arrive late, after React (in development) has closed and reopened the dialog.
      onClose={(e) => e.target === e.currentTarget && !e.currentTarget.open && onClose()}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" className="icon" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      {children}
    </dialog>
  )
}
