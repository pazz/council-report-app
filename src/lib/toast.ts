import { useSyncExternalStore } from 'react'

// One short message at the foot of the screen, with Undo where something can be put back.
export interface ToastMessage {
  text: string
  undo?: () => Promise<unknown>
}

let current: ToastMessage | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(next?: ToastMessage) {
  clearTimeout(timer)
  current = next
  listeners.forEach((l) => l())
  if (next) timer = setTimeout(() => show(), next.undo ? 7000 : 3500)
}

export const toast = (text: string, undo?: () => Promise<unknown>) => show({ text, undo })

export async function undoToast(): Promise<void> {
  const undo = current?.undo
  show()
  try {
    await undo?.()
  } catch (e) {
    toast('Could not undo it: ' + (e as Error).message)
  }
}

export const useToast = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  )
