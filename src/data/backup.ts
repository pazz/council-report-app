import type { Report, Sighting, Spot } from '../types'

export const BACKUP_FORMAT = 'council-report-backup'

// The reporter's details from Settings (name, email, postcode, ward), so that a restore brings them back.
export type Details = Partial<Record<'name' | 'email' | 'postcode' | 'homeWard', string>>

interface Backup {
  spots: Spot[]
  sightings: Sighting[]
  reports: Report[] // missing from backups before 20 December 2026
  details?: Details // missing from backups before 21 December 2026
}

// Blobs do not survive JSON, so photos travel as data URLs.
async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type};base64,${btoa(binary)}`
}

// One JSON record per line, each turned into a Blob at once: hundreds of photos never sit in
// one giant string, which a phone's browser could not hold.
export async function serialiseBackup({ spots, sightings, reports, details }: Backup): Promise<Blob> {
  const line = (record: unknown) => new Blob([JSON.stringify(record) + '\n'])
  const parts = [
    line({ format: BACKUP_FORMAT, version: 2, exportedAt: new Date().toISOString(), details }),
    ...spots.map((spot) => line({ spot })),
    ...reports.map((report) => line({ report })),
  ]
  for (const s of sightings) parts.push(line({ sighting: { ...s, photo: await toDataUrl(s.photo) } }))
  return new Blob(parts, { type: 'application/x-ndjson' })
}

async function* lines(file: Blob) {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    const parts = (rest + value).split('\n')
    rest = parts.pop()!
    yield* parts
  }
  if (rest) yield rest
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isNum = (v: unknown) => v === undefined || Number.isFinite(v)

// Reads and checks the whole file before anything is restored. Throws a readable error.
// Also reads version 1, which was a single JSON object holding both lists.
export async function parseBackup(file: Blob): Promise<Backup> {
  const spots: Spot[] = []
  const reports: Report[] = []
  const raw: (Sighting & { photo: string })[] = []
  let header
  try {
    for await (const text of lines(file)) {
      if (!text.trim()) continue
      const record = JSON.parse(text)
      if (!header) header = record
      if (record.spot) spots.push(record.spot)
      if (record.report) reports.push(record.report)
      if (record.sighting) raw.push(record.sighting)
      if (Array.isArray(record.spots)) spots.push(...record.spots)
      if (Array.isArray(record.sightings)) raw.push(...record.sightings)
    }
  } catch {
    throw new Error('That file is not a backup from this app.')
  }
  if (header?.format !== BACKUP_FORMAT) throw new Error('That file is not a backup from this app.')

  const spotIds = new Set<string>()
  for (const [i, p] of spots.entries()) {
    if (!isText(p?.id) || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || !Number.isFinite(p.radius))
      throw new Error(`Spot ${i + 1} in the backup is damaged.`)
    spotIds.add(p.id)
  }
  const sightings: Sighting[] = []
  for (const [i, s] of raw.entries()) {
    const bad = new Error(`Sighting ${i + 1} in the backup is damaged.`)
    if (!isText(s?.id) || isNaN(Date.parse(s.takenAt)) || !isNum(s.lat) || !isNum(s.lon) || !Array.isArray(s.reportedAt)) throw bad
    if (s.spotId !== undefined && !spotIds.has(s.spotId)) throw bad
    if (!isText(s.photo) || !s.photo.startsWith('data:image/')) throw bad
    sightings.push({ ...s, photo: await (await fetch(s.photo)).blob() })
  }
  for (const [i, r] of reports.entries())
    if (!isText(r?.id) || !spotIds.has(r.spotId) || !Array.isArray(r.sightingIds) || isNaN(Date.parse(r.at)))
      throw new Error(`Report ${i + 1} in the backup is damaged.`)
  const details: Details = {}
  for (const k of ['name', 'email', 'postcode', 'homeWard'] as const)
    if (typeof header.details?.[k] === 'string') details[k] = header.details[k]
  return { spots, sightings, reports, details }
}
