import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { makeSpot, relocateUnplaced, setLocation } from '../data/store'
import { KINDS, kindOf } from '../lib/kinds'
import { Thumb } from '../components/Thumb'
import { SightingSheet } from '../components/SightingSheet'
import { MapPicker } from '../components/MapPicker'
import type { Sighting } from '../types'

export function SightingsView() {
  const data = useLiveQuery(async () => ({
    spots: await db.spots.toArray(),
    sightings: await db.sightings.orderBy('takenAt').reverse().toArray(),
  }))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string>()
  const [mapOpen, setMapOpen] = useState(false)
  const [error, setError] = useState('')
  if (!data) return null
  const { spots, sightings } = data

  const toggle = (id: string) => setSelected((old) => new Set(old.has(id) ? [...old].filter((x) => x !== id) : [...old, id]))
  const ids = [...selected]
  const done = () => setSelected(new Set())

  const loose = sightings.filter((s) => !s.spotId)
  const groups = new Map<string, Sighting[]>()
  for (const s of loose) {
    const key =
      s.lat === undefined ? 'Needs a location' : s.street ? [s.street, s.postcode].filter(Boolean).join(', ') : 'Street not looked up yet'
    groups.set(key, [...(groups.get(key) ?? []), s])
  }

  return (
    <section className={selected.size ? 'selecting' : undefined}>
      <h1>Sightings</h1>
      <h2>Spots</h2>
      {spots.length === 0 && <p className="hint">No spots yet. Select photos below and press “Make spot”.</p>}
      <ul className="spots">
        {spots.map((p) => {
          const mine = sightings.filter((s) => s.spotId === p.id)
          const open = mine.filter((s) => !s.reportedAt.length).length
          return (
            <li key={p.id}>
              <a href={'#/spot/' + p.id} className="card">
                <strong>{p.name}</strong>
                <span>
                  {KINDS[kindOf(p)].label} · {mine.length} sighting{mine.length === 1 ? '' : 's'}, {open} unreported
                </span>
              </a>
            </li>
          )
        })}
      </ul>
      <h2>Not in a spot</h2>
      {loose.length === 0 ? (
        <p className="hint">Nothing here.</p>
      ) : (
        <p className="hint">Tap photos to select them; the i button opens one</p>
      )}
      {[...groups].map(([name, list]) => (
        <div key={name}>
          <div className="group-head">
            <h3>
              {name} ({list.length})
            </h3>
            <button type="button" className="small" onClick={() => setSelected(new Set([...selected, ...list.map((s) => s.id)]))}>
              Select all
            </button>
          </div>
          <div className="grid">
            {list.map((s) => (
              <Thumb key={s.id} s={s} selected={selected.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </div>
      ))}
      {groups.has('Street not looked up yet') && (
        <button type="button" onClick={() => void relocateUnplaced()}>
          Look up streets again
        </button>
      )}
      {error && <p className="warn">{error}</p>}
      {selected.size > 0 && (
        <div className="actions">
          <span>{selected.size} selected</span>
          <button type="button" onClick={() => setMapOpen(true)}>
            Set location
          </button>
          <button
            type="button"
            className="primary"
            onClick={() =>
              makeSpot(ids).then(
                (id) => (done(), (location.hash = '#/spot/' + id)),
                (e) => setError(e.message),
              )
            }
          >
            Make spot
          </button>
          {spots.length > 0 && (
            <select
              aria-label="Add to spot"
              value=""
              onChange={(e) => db.sightings.where('id').anyOf(ids).modify({ spotId: e.target.value }).then(done)}
            >
              <option value="">Add to spot…</option>
              {spots.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="danger"
            onClick={() => confirm(`Delete ${ids.length} photo${ids.length === 1 ? '' : 's'}?`) && db.sightings.bulkDelete(ids).then(done)}
          >
            Delete
          </button>
          <button type="button" onClick={done}>
            Clear
          </button>
        </div>
      )}
      {openId && <SightingSheet id={openId} onClose={() => setOpenId(undefined)} />}
      {mapOpen && (
        <MapPicker
          onClose={() => setMapOpen(false)}
          onPick={(lat, lon) => {
            setMapOpen(false)
            done()
            void setLocation(ids, lat, lon)
          }}
        />
      )}
    </section>
  )
}
