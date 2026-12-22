import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import type { Sighting } from '../types'
import { Warning } from './Warning'

// Where a sighting is, in words, with a warning when it is outside Liverpool.
export function Place({ s }: { s: Sighting }) {
  const spot = useLiveQuery(() => (s.spotId ? db.spots.get(s.spotId) : undefined), [s.spotId])
  if (s.lat === undefined) return <Warning>No location yet. Set it on the map.</Warning>
  return (
    <div className="place">
      {s.street ? [s.street, s.postcode].filter(Boolean).join(', ') : 'Looking up the street…'}
      {spot && (
        <>
          <br />
          Spot: <a href={'#/spot/' + spot.id}>{spot.name}</a>
        </>
      )}
      {s.council && s.council !== 'Liverpool' && (
        <Warning>This is {s.council}, not Liverpool: the Liverpool form is the wrong one.</Warning>
      )}
    </div>
  )
}
