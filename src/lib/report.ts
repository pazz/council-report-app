import type { Sighting, Spot } from '../types'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (n: number) => String(n).padStart(2, '0')
export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const shortDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
export const longDate = (d: Date) => `${DAYS[d.getDay()]} ${shortDate(d)}`
export const plate = (reg?: string) => reg?.trim().toUpperCase().replace(/\s+/g, ' ') ?? ''
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

export interface Draft {
  what: string // "Tell us how and when existing parking restrictions are being ignored"
  when: string // "Times and days when the problem is at its worst"
  subject: string
  letter: string // to the ward councillors
}

// Report text for a batch of sightings at one spot. `all` is every sighting there, reported or not.
// Under "Yours sincerely,": the name, then the postcode, saying so when it is in the councillors' ward.
export const signature = (name: string, postcode: string, inTheirWard: boolean) =>
  [name || '[your name]', postcode && (inTheirWard ? `${postcode}, in your ward` : postcode)].filter(Boolean).join('\n')

// signature: the lines under "Yours sincerely," (name, and postcode if known).
export function draft(spot: Spot, batch: Sighting[], all: Sighting[], signature: string, councillors: string[]): Draft {
  const times = batch.map((s) => new Date(s.takenAt)).sort((a, b) => +a - +b)
  const first = times[0]
  const last = times[times.length - 1]
  const days = new Set(times.map((t) => t.toDateString())).size
  const where = `${spot.street || spot.name}${spot.postcode ? ` (${spot.postcode})` : ''}`

  const plates = new Map<string, number>()
  for (const s of batch) {
    const reg = plate(s.reg)
    if (reg) plates.set(reg, (plates.get(reg) ?? 0) + 1)
  }
  const repeats = [...plates].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1])

  const lines = [...batch]
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    .map((s) => {
      const t = new Date(s.takenAt)
      return `- ${longDate(t)}, ${hhmm(t)}${plate(s.reg) ? `, ${plate(s.reg)}` : ''}`
    })

  const allTimes = all.map((s) => s.takenAt).sort()
  const earlier = all.length > batch.length

  const what = [
    `Vehicles are repeatedly parked in the marked cycle lane on ${where}, forcing cyclists out into the traffic.`,
    days === 1
      ? `On ${shortDate(first)} I photographed ${plural(batch.length, 'vehicle')} parked there.`
      : `Between ${shortDate(first)} and ${shortDate(last)} I photographed ${plural(batch.length, 'vehicle')} parked there on ${days} different days.`,
    repeats.length ? `Some vehicles are there again and again: ${repeats.map(([r, n]) => `${r} (${n} times)`).join(', ')}.` : '',
    earlier ? `In total I have recorded ${all.length} such cases here since ${shortDate(new Date(allTimes[0]))}.` : '',
    `The attached photographs show each occasion:`,
  ]
    .filter(Boolean)
    .join(' ')
    .concat('\n', lines.join('\n'))

  const byDay = new Map<number, number>()
  for (const t of times) byDay.set(t.getDay(), (byDay.get(t.getDay()) ?? 0) + 1)
  const dayList = [1, 2, 3, 4, 5, 6, 0]
    .filter((d) => byDay.has(d))
    .map((d) => `${DAYS[d]} (${byDay.get(d)})`)
    .join(', ')
  const minutes = times.map((t) => t.getHours() * 60 + t.getMinutes()).sort((a, b) => a - b)
  const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
  const when = `Seen on ${dayList}, between ${clock(minutes[0])} and ${clock(minutes[minutes.length - 1])}.`

  const names = councillors
    .map((n) =>
      n
        .replace(/^Councillor\s+/i, '')
        .split(' ')
        .pop(),
    )
    .filter(Boolean)
  const subject = `Repeated parking in the cycle lane on ${spot.street || spot.name}`
  const letter = [
    names.length
      ? `Dear Councillor${names.length > 1 ? 's' : ''} ${names.join(', ').replace(/, ([^,]*)$/, ' and $1')},`
      : 'Dear Councillor,',
    `I am writing about a recurring parking problem in your ward.`,
    what,
    `${when} I have reported this to the council through its problem parking form. I would be grateful if you could ask for regular enforcement patrols at this location, or for camera enforcement of the cycle lane.`,
    `Yours sincerely,\n${signature}`,
  ].join('\n\n')

  return { what, when, subject, letter }
}

// "2026-03-04_08-15_smithdown-road.jpg", for the attached files.
export function photoName(s: Sighting, i: number): string {
  const t = new Date(s.takenAt)
  const street = (s.street ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}_${pad(t.getHours())}-${pad(t.getMinutes())}${street ? '_' + street : ''}_${i + 1}.jpg`
}
