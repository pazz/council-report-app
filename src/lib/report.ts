import type { Report, ReportKind, Risk, Sighting, Spot } from '../types'
import { RISKS } from './kinds'
import { tidyPostcode } from './geo'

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

// Under "Yours sincerely,": the name, then the postcode, saying so when it is in the councillors' ward.
export const signature = (name: string, postcode: string, inTheirWard: boolean) =>
  [name || '[your name]', postcode && (inTheirWard ? `${tidyPostcode(postcode)}, in your ward` : tidyPostcode(postcode))]
    .filter(Boolean)
    .join('\n')

// "a, b and c"
const and = (items: string[]) => items.join(', ').replace(/, ([^,]*)$/, ' and $1')

export interface DraftInput {
  kind: ReportKind
  spot: Spot
  batch: Sighting[] // the photos of this report
  all: Sighting[] // every photo of the spot, reported or not
  risks: Risk[] // who is put at risk
  earlier: Report[] // earlier reports of the same kind at this spot, oldest first
  signature: string // the lines under "Yours sincerely,"
  councillors: string[] // their names, for "Dear Councillors …"
}

// The text of a report, built from parts: the facts (by kind, for one occasion or several), who is
// put at risk, the context (dates, times, plates, earlier reports) and the request (by kind and by
// where it goes). [In square brackets]: for the reporter to fill in or delete.
export function draft({ kind, spot, batch, all, risks, earlier, signature, councillors }: DraftInput): Draft {
  const times = batch.map((s) => new Date(s.takenAt)).sort((a, b) => +a - +b)
  const first = times[0]
  const last = times[times.length - 1]
  const days = new Set(times.map((t) => t.toDateString())).size
  const once = batch.length === 1 // one occasion: told as a single event
  const where = `${spot.street || spot.name}${spot.postcode ? ` (${spot.postcode})` : ''}`
  const street = spot.street || spot.name
  const at = `${longDate(first)} at ${hhmm(first)}`

  const plates = new Map<string, number>()
  for (const s of batch) {
    const reg = plate(s.reg)
    if (reg) plates.set(reg, (plates.get(reg) ?? 0) + 1)
  }
  const repeats = [...plates].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1])
  const reg = plate(batch.find((s) => plate(s.reg))?.reg)
  const vehicle = reg ? `a vehicle (${reg})` : 'a vehicle'

  const byDay = new Map<number, number>()
  for (const t of times) byDay.set(t.getDay(), (byDay.get(t.getDay()) ?? 0) + 1)
  const dayList = [1, 2, 3, 4, 5, 6, 0]
    .filter((d) => byDay.has(d))
    .map((d) => `${DAYS[d]} (${byDay.get(d)})`)
    .join(', ')
  const minutes = times.map((t) => t.getHours() * 60 + t.getMinutes()).sort((a, b) => a - b)
  const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
  const when = once
    ? `${longDate(first)}, ${hhmm(first)}.`
    : `Seen on ${dayList}, between ${clock(minutes[0])} and ${clock(minutes[minutes.length - 1])}.`

  // The facts.
  const parked = kind === 'parking' ? ' parked there' : ''
  const noun = kind === 'parking' ? 'vehicle' : 'occasion'
  const counted =
    days === 1
      ? `On ${shortDate(first)} I photographed ${plural(batch.length, noun)}${parked}.`
      : `Between ${shortDate(first)} and ${shortDate(last)} I photographed ${plural(batch.length, noun)}${parked} on ${days} different days.`
  const facts = {
    parking: once
      ? `On ${at}, ${vehicle} was parked in the marked cycle lane on ${where}.`
      : `Vehicles are repeatedly parked in the marked cycle lane on ${where}. ${counted}`,
    speeding: once
      ? `On ${at}, ${vehicle} was driven far too fast on ${where}.`
      : `Vehicles regularly drive too fast on ${where}. ${counted}`,
    driver: `On ${at}, on ${where}, the driver of ${vehicle} [was driving far too fast / overtook me dangerously close / describe what happened].`,
    damage: `The cycle lane on ${where} is damaged: [describe it, for example a pothole about 5 cm deep and 30 cm wide]. I photographed it on ${at}.`,
    layout: `The layout of ${where} is unsafe: [the bus stop is in the cycle lane, so people cycling have to pull out into the traffic around stopped buses / the cycle lane is too narrow, so people cycling have to ride in the road / vehicles park across the route and block it, and no markings stop them / there is no safe way to cross the road here: no lights for people walking or cycling]. I photographed it on ${at}.`,
  }[kind]

  // Who is put at risk, and for parking and damage what it does to people cycling.
  const how = !risks.includes('cycling')
    ? ''
    : kind === 'parking'
      ? `People cycling have to pull out into the traffic around ${once ? 'it' : 'them'}.`
      : kind === 'damage'
        ? 'People cycling have to swerve around it into the traffic.'
        : ''
  const danger = [how, risks.length ? `This puts ${and(risks.map((r) => RISKS[r]))} at risk.` : ''].filter(Boolean).join(' ')

  // The context: repeated plates, the running total, earlier reports; then the photos.
  const allTimes = all.map((s) => s.takenAt).sort()
  const context = [
    kind === 'parking' && repeats.length
      ? `Some vehicles are there again and again: ${repeats.map(([r, n]) => `${r} (${n} times)`).join(', ')}.`
      : '',
    !once && all.length > batch.length && (kind === 'parking' || kind === 'speeding')
      ? `In total I have recorded ${all.length} such cases here since ${shortDate(new Date(allTimes[0]))}.`
      : '',
    earlier.length
      ? `I have reported this here ${earlier.length === 1 ? 'once' : `${earlier.length} times`} before, most recently on ${shortDate(new Date(earlier[earlier.length - 1].at))}.`
      : '',
  ]
  const lines = [...batch]
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    .map((s) => {
      const t = new Date(s.takenAt)
      return `- ${longDate(t)}, ${hhmm(t)}${plate(s.reg) ? `, ${plate(s.reg)}` : ''}`
    })
  const photos = once
    ? 'The attached photograph shows it; the camera records the time on the image.'
    : 'The attached photographs show each occasion:'
  const what = [facts, danger, ...context, photos].filter(Boolean).join(' ') + (once ? '' : '\n' + lines.join('\n'))

  // The letter to the ward councillors.
  const names = councillors
    .map((n) =>
      n
        .replace(/^Councillor\s+/i, '')
        .split(' ')
        .pop(),
    )
    .filter((n): n is string => !!n)
  const subject = {
    parking: once ? `Vehicle parked in the cycle lane on ${street}` : `Repeated parking in the cycle lane on ${street}`,
    speeding: `Speeding on ${street}`,
    driver: `Dangerous driving on ${street}`,
    damage: `Damaged cycle lane on ${street}`,
    layout: `Unsafe road layout on ${street}`,
  }[kind]
  const about = {
    parking: once ? 'a vehicle parked in a cycle lane in your ward' : 'a recurring parking problem in your ward',
    speeding: 'speeding in your ward',
    driver: 'dangerous driving in your ward',
    damage: 'a damaged cycle lane in your ward',
    layout: 'a part of the road in your ward that is unsafe',
  }[kind]
  const pattern = once ? '' : when + ' '
  const ask = {
    parking: `${pattern}I have reported this to the council through its problem parking form. I would be grateful if you could ask for regular enforcement patrols here, or for camera enforcement of the cycle lane.`,
    speeding: `${pattern}I would be grateful if you could ask for speed checks here and for measures that slow traffic down, such as traffic calming or a lower speed limit.`,
    driver: 'I have reported this to Merseyside Police.',
    damage: 'I have reported it to the council. I would be grateful if you could make sure it is repaired soon.',
    layout:
      "I would be grateful if you could ask the council's highways team to change the layout here so that it is safe, for example [by moving the bus stop out of the cycle lane / by widening the lane / with yellow lines or bollards that keep the route clear / with a crossing with lights for people walking and cycling (a toucan crossing)].",
  }[kind]
  const letter = [
    names.length ? `Dear Councillor${names.length > 1 ? 's' : ''} ${and(names)},` : 'Dear Councillor,',
    `I am writing about ${about}.`,
    what,
    ask,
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
