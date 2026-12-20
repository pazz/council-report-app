import type { Sighting, Spot } from '../types'
import { kindOf } from './kinds'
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

// Report text for a batch of sightings at one spot. `all` is every sighting there, reported or not.
// Under "Yours sincerely,": the name, then the postcode, saying so when it is in the councillors' ward.
export const signature = (name: string, postcode: string, inTheirWard: boolean) =>
  [name || '[your name]', postcode && (inTheirWard ? `${tidyPostcode(postcode)}, in your ward` : tidyPostcode(postcode))]
    .filter(Boolean)
    .join('\n')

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

  const byDay = new Map<number, number>()
  for (const t of times) byDay.set(t.getDay(), (byDay.get(t.getDay()) ?? 0) + 1)
  const dayList = [1, 2, 3, 4, 5, 6, 0]
    .filter((d) => byDay.has(d))
    .map((d) => `${DAYS[d]} (${byDay.get(d)})`)
    .join(', ')
  const minutes = times.map((t) => t.getHours() * 60 + t.getMinutes()).sort((a, b) => a - b)
  const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
  const when =
    kindOf(spot) === 'one-parking'
      ? `${longDate(first)}, ${hhmm(first)}.`
      : `Seen on ${dayList}, between ${clock(minutes[0])} and ${clock(minutes[minutes.length - 1])}.`

  const at = `${longDate(first)} at ${hhmm(first)}`
  const reg = plate(batch.find((s) => plate(s.reg))?.reg)
  const vehicle = reg ? `a vehicle (${reg})` : 'a vehicle'
  const photos = batch.length === 1 ? 'The attached photograph shows it' : 'The attached photographs show it'
  const recorded = [
    days === 1
      ? `On ${shortDate(first)} I recorded ${plural(batch.length, 'occasion')}.`
      : `Between ${shortDate(first)} and ${shortDate(last)} I recorded ${plural(batch.length, 'occasion')} on ${days} different days.`,
    earlier ? `In total I have recorded ${all.length} such cases here since ${shortDate(new Date(allTimes[0]))}.` : '',
    `The attached photographs show each occasion:`,
  ]
  const list = '\n' + lines.join('\n')
  const kind = kindOf(spot)

  // [In square brackets]: for the reporter to fill in or delete.
  const what = {
    'lane-parking':
      [
        `Vehicles are repeatedly parked in the marked cycle lane on ${where}, forcing cyclists out into the traffic.`,
        days === 1
          ? `On ${shortDate(first)} I photographed ${plural(batch.length, 'vehicle')} parked there.`
          : `Between ${shortDate(first)} and ${shortDate(last)} I photographed ${plural(batch.length, 'vehicle')} parked there on ${days} different days.`,
        repeats.length ? `Some vehicles are there again and again: ${repeats.map(([r, n]) => `${r} (${n} times)`).join(', ')}.` : '',
        earlier ? `In total I have recorded ${all.length} such cases here since ${shortDate(new Date(allTimes[0]))}.` : '',
        `The attached photographs show each occasion:`,
      ]
        .filter(Boolean)
        .join(' ') + list,
    speeding:
      [`Vehicles regularly drive too fast on ${where}, which puts people cycling and walking there in danger.`, ...recorded]
        .filter(Boolean)
        .join(' ') + list,
    'one-parking': `On ${at}, ${vehicle} was parked in the marked cycle lane on ${where}, forcing cyclists out into the traffic. ${photos}; my camera records the time on the image.`,
    'one-driving': `On ${at}, on ${where}, the driver of ${vehicle} [was driving far too fast / overtook me dangerously close / describe what happened]. ${photos}; my helmet camera records the time on the image.`,
    damage: `The cycle lane on ${where} is damaged: [describe it, for example a pothole about 5 cm deep and 30 cm wide]. People cycling have to swerve around it into the traffic. I photographed it on ${at}. ${photos}.`,
    layout: `The layout of ${where} puts people cycling in danger: [the bus stop is in the cycle lane, so cyclists have to pull out into the traffic around stopped buses / the cycle lane is too narrow, so cyclists have to ride in the road / vehicles park across the cycle route and block it, and no markings stop them / there is no safe way to cross the road here: no lights for people walking or cycling]. I photographed it on ${at}. ${photos}.`,
  }[kind]

  const names = councillors
    .map((n) =>
      n
        .replace(/^Councillor\s+/i, '')
        .split(' ')
        .pop(),
    )
    .filter(Boolean)
  const subject = {
    'lane-parking': `Repeated parking in the cycle lane on ${spot.street || spot.name}`,
    speeding: `Speeding on ${spot.street || spot.name}`,
    'one-parking': `Vehicle parked in the cycle lane on ${spot.street || spot.name}`,
    'one-driving': `Dangerous driving on ${spot.street || spot.name}`,
    damage: `Damaged cycle lane on ${spot.street || spot.name}`,
    layout: `Unsafe layout for cycling on ${spot.street || spot.name}`,
  }[kind]
  const about = {
    'lane-parking': 'a recurring parking problem in your ward',
    speeding: 'a recurring speeding problem in your ward',
    'one-parking': 'a vehicle parked in a cycle lane in your ward',
    'one-driving': 'dangerous driving in your ward',
    damage: 'a damaged cycle lane in your ward',
    layout: 'a part of the road in your ward that is unsafe to cycle',
  }[kind]
  const ask = {
    'lane-parking': `${when} I have reported this to the council through its problem parking form. I would be grateful if you could ask for regular enforcement patrols at this location, or for camera enforcement of the cycle lane.`,
    speeding: `${when} I would be grateful if you could ask for speed checks at this location and for measures that slow traffic down, such as traffic calming or a lower speed limit.`,
    'one-parking': 'I have reported this to the council through its problem parking form.',
    'one-driving': 'I have reported this to Merseyside Police.',
    damage:
      'I have reported it to the council. I would be grateful if you could make sure it is repaired soon: until then it is a danger to people cycling.',
    layout:
      "I would be grateful if you could ask the council's highways team to change the layout here so that it is safe to cycle and walk, for example [by moving the bus stop out of the cycle lane / by widening the lane / with yellow lines or bollards that keep the route clear / with a crossing with lights for people walking and cycling (a toucan crossing)].",
  }[kind]
  const letter = [
    names.length
      ? `Dear Councillor${names.length > 1 ? 's' : ''} ${names.join(', ').replace(/, ([^,]*)$/, ' and $1')},`
      : 'Dear Councillor,',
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
