import type { Sighting, Spot } from '../types'

export const BACKUP_FORMAT = 'council-report-backup'

interface Backup {
  spots: Spot[]
  sightings: Sighting[]
}

// Blobs do not survive JSON, so photos travel as data URLs.
async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type};base64,${btoa(binary)}`
}

export async function serialiseBackup({ spots, sightings }: Backup): Promise<string> {
  const encoded = await Promise.all(sightings.map(async (s) => ({ ...s, photo: await toDataUrl(s.photo) })))
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), spots, sightings: encoded })
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isNum = (v: unknown) => v === undefined || Number.isFinite(v)

// Checks the whole file before anything is restored. Throws a readable error.
export async function parseBackup(json: string): Promise<Backup> {
  let data
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  if (data?.format !== BACKUP_FORMAT || !Array.isArray(data.spots) || !Array.isArray(data.sightings))
    throw new Error('That file is not a backup from this app.')
  const spotIds = new Set<string>()
  for (const [i, p] of (data.spots as Spot[]).entries()) {
    if (!isText(p.id) || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || !Number.isFinite(p.radius))
      throw new Error(`Spot ${i + 1} in the backup is damaged.`)
    spotIds.add(p.id)
  }
  const sightings: Sighting[] = await Promise.all(
    (data.sightings as (Sighting & { photo: string })[]).map(async (s, i) => {
      const bad = () => new Error(`Sighting ${i + 1} in the backup is damaged.`)
      if (!isText(s.id) || isNaN(Date.parse(s.takenAt)) || !isNum(s.lat) || !isNum(s.lon) || !Array.isArray(s.reportedAt)) throw bad()
      if (s.spotId !== undefined && !spotIds.has(s.spotId)) throw bad()
      if (!isText(s.photo) || !s.photo.startsWith('data:image/')) throw bad()
      return { ...s, photo: await (await fetch(s.photo)).blob() }
    }),
  )
  return { spots: data.spots, sightings }
}
