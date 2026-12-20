import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { readPref } from './prefs'

// Photos live only in the app: after this many photos not in a backup, Settings and Sightings say so.
export const REMIND_AFTER = 20

// How many photos were added since the last backup (all of them before the first).
export function useUnsaved(backupAt = readPref('backupAt')): number {
  return useLiveQuery(() => (backupAt ? db.sightings.filter((s) => s.createdAt > backupAt).count() : db.sightings.count()), [backupAt]) ?? 0
}
