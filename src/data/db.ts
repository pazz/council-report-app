import Dexie, { type EntityTable } from 'dexie'
import type { Sighting, Spot } from '../types'

export const db = new Dexie('council-report') as Dexie & {
  sightings: EntityTable<Sighting, 'id'>
  spots: EntityTable<Spot, 'id'>
}
db.version(1).stores({ sightings: 'id, takenAt, spotId', spots: 'id' })

// An old tab on an older schema would block this one forever; make it step aside.
db.on('versionchange', () => {
  db.close()
  window.location.reload()
})
