import type { Sighting } from '../types'
import { plate } from './report'

// What a spot's photos show together: plates seen more than once, the busiest hour, and each
// photo's place on a line of the day.
export interface Evidence {
  repeats: [reg: string, times: number][] // most often first
  busiest?: { hour: number; count: number } // only when it says something: 3 photos or more, 2 or more in the hour
  dots: { id: string; at: number; level: number; reported: boolean }[] // at: 0 to 100 along the line; level: stacked where they would overlap
  levels: number
}

export const DAY_FROM = 6
export const DAY_TO = 20
const DOT = 4.6 // the width of a dot with its gap, in the same 0 to 100

export function evidence(sightings: Sighting[]): Evidence {
  const plates = new Map<string, number>()
  const hours = new Map<number, number>()
  for (const s of sightings) {
    const reg = plate(s.reg)
    if (reg) plates.set(reg, (plates.get(reg) ?? 0) + 1)
    const hour = new Date(s.takenAt).getHours()
    hours.set(hour, (hours.get(hour) ?? 0) + 1)
  }
  const [hour, count] = [...hours].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0]

  const ends: number[] = [] // the last dot on each level
  const dots = sightings
    .map((s) => {
      const t = new Date(s.takenAt)
      const at = ((t.getHours() + t.getMinutes() / 60 - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100
      return { id: s.id, at: Math.max(0, Math.min(100, at)), reported: s.reportedAt.length > 0 }
    })
    .sort((a, b) => a.at - b.at)
    .map((d) => {
      const free = ends.findIndex((end) => d.at - end > DOT)
      const level = free < 0 ? ends.length : free
      ends[level] = d.at
      return { ...d, level }
    })

  return {
    repeats: [...plates].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]),
    busiest: sightings.length > 2 && count > 1 ? { hour, count } : undefined,
    dots,
    levels: ends.length,
  }
}
