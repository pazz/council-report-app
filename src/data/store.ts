import { db } from './db'
import { generateId } from '../lib/id'
import { locate, nearestSpot } from '../lib/geo'
import type { Report, ReportKind, Risk, Route, Sighting, Spot } from '../types'

export async function addSighting(photo: Blob, takenAt: Date, lat?: number, lon?: number, note?: string, source?: string): Promise<string> {
  const id = generateId()
  const createdAt = new Date().toISOString()
  await db.sightings.add({
    id,
    photo,
    takenAt: takenAt.toISOString(),
    lat,
    lon,
    note,
    ...(source && { source }),
    reportedAt: [],
    createdAt,
  })
  navigator.storage?.persist?.().catch(() => {})
  // Not awaited: the street look-up can take a while and the next photo should not wait for it.
  if (lat !== undefined && lon !== undefined) void setLocation([id], lat, lon)
  return id
}

// Moves sightings to a point, joins them to the spot there (if they have none), then looks up the street.
export async function setLocation(ids: string[], lat: number, lon: number): Promise<void> {
  const spot = nearestSpot(lat, lon, await db.spots.toArray())
  await db.transaction('rw', db.sightings, async () => {
    for (const id of ids) {
      const s = await db.sightings.get(id)
      if (s) await db.sightings.update(id, { lat, lon, spotId: s.spotId ?? spot?.id })
    }
  })
  try {
    const place = await locate(lat, lon)
    await db.sightings
      .where('id')
      .anyOf(ids)
      .modify((s) => void Object.assign(s, place))
  } catch (e) {
    console.warn('look-up failed', e) // the sighting keeps its position; the street can be looked up again later
  }
}

export async function relocateUnplaced(): Promise<void> {
  const missing = (await db.sightings.toArray()).filter((s) => s.lat !== undefined && !s.street)
  for (const s of missing) await setLocation([s.id], s.lat!, s.lon!)
}

export async function makeSpot(ids: string[]): Promise<string> {
  const chosen = (await db.sightings.bulkGet(ids)).filter((s): s is Sighting => !!s && s.lat !== undefined)
  if (!chosen.length) throw new Error('Choose sightings that have a location.')
  const lat = chosen.reduce((a, s) => a + s.lat!, 0) / chosen.length
  const lon = chosen.reduce((a, s) => a + s.lon!, 0) / chosen.length
  const first = chosen.find((s) => s.street) ?? chosen[0]
  const spot: Spot = {
    id: generateId(),
    name: [first.street, first.postcode].filter(Boolean).join(', ') || 'New spot',
    lat,
    lon,
    radius: 50,
    street: first.street ?? '',
    postcode: first.postcode ?? '',
    ward: first.ward ?? '',
    council: first.council ?? '',
    recipients: '',
    createdAt: new Date().toISOString(),
  }
  await db.transaction('rw', db.spots, db.sightings, async () => {
    await db.spots.add(spot)
    await db.sightings.where('id').anyOf(ids).modify({ spotId: spot.id })
    await claimNearby(spot)
  })
  return spot.id
}

// Unassigned sightings inside the spot's radius join it.
export async function claimNearby(spot: Spot): Promise<void> {
  await db.sightings
    .filter((s) => !s.spotId && s.lat !== undefined && nearestSpot(s.lat, s.lon!, [spot]) !== undefined)
    .modify({ spotId: spot.id })
}

export async function deleteSpot(id: string): Promise<void> {
  await db.transaction('rw', db.spots, db.sightings, db.reports, async () => {
    await db.sightings.where('spotId').equals(id).modify({ spotId: undefined })
    await db.reports.where('spotId').equals(id).delete()
    await db.spots.delete(id)
  })
}

// Keeps a report: the photos are stamped with today's date (once a day), and the spot remembers
// the kind and who was at risk for next time. Returns its id, for addRoute.
export async function recordReport(spot: Spot, kind: ReportKind, route: Route, ids: string[], risks: Risk[]): Promise<string> {
  const today = new Date().toLocaleDateString('en-CA') // local YYYY-MM-DD; toISOString would give the UTC date
  const report: Report = { id: generateId(), spotId: spot.id, kind, route, sightingIds: ids, at: new Date().toISOString() }
  await db.transaction('rw', db.spots, db.sightings, db.reports, async () => {
    await db.reports.add(report)
    await db.spots.update(spot.id, { lastKind: kind, risks })
    await db.sightings
      .where('id')
      .anyOf(ids)
      .modify((s) => {
        if (!s.reportedAt.includes(today)) s.reportedAt = [...s.reportedAt, today]
      })
  })
  return report.id
}

// The same report sent to one more place: still one report, so later ones don't count it twice.
export async function addRoute(id: string, route: Route): Promise<void> {
  await db.reports
    .where('id')
    .equals(id)
    .modify((r) => {
      if (r.route !== route && !r.also?.includes(route)) r.also = [...(r.also ?? []), route]
    })
}

// Deletes photos, and returns what puts them back.
export async function deleteSightings(ids: string[]): Promise<() => Promise<unknown>> {
  const gone = (await db.sightings.bulkGet(ids)).filter((s): s is Sighting => !!s)
  await db.sightings.bulkDelete(ids)
  return () => db.sightings.bulkPut(gone)
}

// Puts photos in a spot, or (undefined) in none, and returns what undoes it.
export async function assignSpot(ids: string[], spotId: string | undefined): Promise<() => Promise<unknown>> {
  const before = new Map((await db.sightings.bulkGet(ids)).map((s) => [s?.id, s?.spotId]))
  await db.sightings.where('id').anyOf(ids).modify({ spotId })
  return () =>
    db.sightings
      .where('id')
      .anyOf(ids)
      .modify((s) => void (s.spotId = before.get(s.id)))
}
