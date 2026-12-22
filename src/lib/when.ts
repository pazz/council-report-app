import { hhmm } from './report'

// "Today", "Yesterday", "10 Dec", or "10 Dec 2025" for another year.
export function dayLabel(d: Date, now = new Date()): string {
  const midnight = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year })
}

export const whenLabel = (d: Date, now?: Date) => `${dayLabel(d, now)} ${hhmm(d)}`
