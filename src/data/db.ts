import Dexie, { type EntityTable } from 'dexie'
import type { Report, Sighting, Spot } from '../types'

export const db = new Dexie('council-report') as Dexie & {
  sightings: EntityTable<Sighting, 'id'>
  spots: EntityTable<Spot, 'id'>
  reports: EntityTable<Report, 'id'>
}
db.version(1).stores({ sightings: 'id, takenAt, spotId', spots: 'id' })
db.version(2).stores({ reports: 'id, spotId' }) // 20 December 2026: reports of their own

// An old tab on an older schema would block this one forever; make it step aside.
db.on('versionchange', () => {
  db.close()
  window.location.reload()
})
