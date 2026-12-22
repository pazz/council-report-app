import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { assignSpot, deleteSightings, deleteSpot, makeSpot, relocateUnplaced, setLocation } from '../data/store'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { MapPicker } from '../components/MapPicker'
import { SightingSheet } from '../components/SightingSheet'
import { Photo, Thumb } from '../components/Thumb'
import { Warning } from '../components/Warning'
import { importPictures } from '../lib/importPictures'
import { REMIND_AFTER, useUnsaved } from '../lib/backupReminder'
import { toast } from '../lib/toast'
import { spotName } from '../lib/spotName'
import { dayLabel } from '../lib/when'
import type { Sighting } from '../types'

const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`

export function SightingsView() {
  const data = useLiveQuery(async () => ({
    spots: await db.spots.toArray(),
    reports: await db.reports.toArray(),
    sightings: await db.sightings.orderBy('takenAt').reverse().toArray(),
  }))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string>()
  const [mapOpen, setMapOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [imported, setImported] = useState('')
  const unsaved = useUnsaved()
  if (!data) return null

  const { sightings } = data
  const spots = data.spots
    .map((spot) => {
      const mine = sightings.filter((s) => s.spotId === spot.id)
      const reports = data.reports.filter((r) => r.spotId === spot.id).sort((a, b) => a.at.localeCompare(b.at))
      return { spot, mine, open: mine.filter((s) => !s.reportedAt.length).length, last: reports.at(-1) }
    })
    .sort((a, b) => b.open - a.open || a.spot.name.localeCompare(b.spot.name))

  const toggle = (id: string) => setSelected((old) => new Set(old.has(id) ? [...old].filter((x) => x !== id) : [...old, id]))
  const ids = [...selected]
  const done = () => setSelected(new Set())
  const fail = (e: Error) => toast(e.message)

  const newSpot = async () => {
    const id = await makeSpot(ids)
    done()
    location.assign('#/spot/' + id)
    toast('Spot made.', () => deleteSpot(id))
  }
  const addTo = async (spotId: string) => {
    const undo = await assignSpot(ids, spotId)
    setAdding(false)
    done()
    toast(`${photos(ids.length)} added to the spot.`, undo)
  }
  const remove = async () => {
    const undo = await deleteSightings(ids)
    done()
    toast(`${photos(ids.length)} deleted.`, undo)
  }

  const groups = new Map<string, Sighting[]>()
  for (const s of sightings.filter((s) => !s.spotId)) {
    const key =
      s.lat === undefined ? 'Needs a location' : s.street ? [s.street, s.postcode].filter(Boolean).join(', ') : 'Street not looked up yet'
    groups.set(key, [...(groups.get(key) ?? []), s])
  }

  return (
    <section className={selected.size ? 'selecting' : undefined}>
      <h1>Sightings</h1>
      {unsaved >= REMIND_AFTER && (
        <a className="card line" href="#/settings">
          <Warning>{unsaved} photos are in no backup yet. Uninstalling the app would delete them.</Warning>
          <Icon name="right" />
        </a>
      )}
      {spots.length === 0 && <p className="card empty">No spots yet. Select photos below and press “Make spot”.</p>}
      <ul className="spots">
        {spots.map(({ spot, mine, open, last }) => (
          <li key={spot.id}>
            <a href={'#/spot/' + spot.id} className="card spot">
              {mine[0] ? <Photo s={mine[0]} /> : <span className="photo-space" />}
              <span>
                <strong>{spotName(spot).title}</strong>
                <span className="muted">{spotName(spot).postcode}</span>
                <span className="muted">{last ? `Reported ${lower(dayLabel(new Date(last.at)))}` : 'Not reported yet'}</span>
              </span>
              <span className="count">
                <strong>{open}</strong> to report
              </span>
            </a>
          </li>
        ))}
      </ul>

      <div className="section-head">
        <h2>Not in a spot</h2>
        {/* Pictures from the gallery or another camera; the app's own photos come in by themselves. */}
        <label className="quiet">
          Import pictures
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              // Copied first: clearing the input below empties its live FileList.
              void importPictures([...(e.target.files ?? [])], setImported)
              e.target.value = ''
            }}
          />
        </label>
      </div>
      {imported && (
        <p role="status" className="status">
          {imported}
        </p>
      )}
      {!groups.size && <p className="card empty">Nothing to sort. New photos near a spot join it by themselves.</p>}
      {[...groups].map(([name, list]) => (
        <div key={name} className="group">
          <div className="section-head">
            {name === 'Needs a location' ? (
              <h3 className="warn">
                <Icon name="pin" />
                {name}
              </h3>
            ) : (
              <h3>{name}</h3>
            )}
            <button
              type="button"
              className="quiet"
              aria-label={`Select all in ${name}`}
              onClick={() => setSelected(new Set([...selected, ...list.map((s) => s.id)]))}
            >
              Select {list.length > 1 ? `all ${list.length}` : 'it'}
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

      {selected.size > 0 && (
        <div className="actions">
          <div className="section-head">
            <strong role="status">{photos(selected.size)} selected</strong>
            <button type="button" className="round" aria-label="Clear the selection" onClick={done}>
              <Icon name="x" />
            </button>
          </div>
          <div className="action-row">
            <button type="button" className="primary" onClick={() => newSpot().catch(fail)}>
              <Icon name="plus" />
              Make spot
            </button>
            <button type="button" disabled={!spots.length} onClick={() => setAdding(true)}>
              <Icon name="folder" />
              Add to
            </button>
            <button type="button" onClick={() => setMapOpen(true)}>
              <Icon name="pin" />
              Location
            </button>
            <button type="button" className="danger" onClick={() => remove().catch(fail)}>
              <Icon name="trash" />
              Delete
            </button>
          </div>
        </div>
      )}
      {adding && (
        <Dialog title="Add to which spot?" onClose={() => setAdding(false)}>
          {spots.map(({ spot, mine }) => (
            <button type="button" className="option" key={spot.id} onClick={() => addTo(spot.id).catch(fail)}>
              {mine[0] && <Photo s={mine[0]} />}
              <span>
                {spot.name}
                <small>{photos(mine.length)}</small>
              </span>
            </button>
          ))}
        </Dialog>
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

// "Reported today", but "Reported 10 Dec".
const lower = (day: string) => (/^\d/.test(day) ? day : day.toLowerCase())
