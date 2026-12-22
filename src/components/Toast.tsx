import { undoToast, useToast } from '../lib/toast'

export function Toast() {
  const message = useToast()
  return (
    <div role="status">
      {message && (
        <div className="toast">
          {message.text}
          {message.undo && (
            <button type="button" onClick={() => void undoToast()}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  )
}
