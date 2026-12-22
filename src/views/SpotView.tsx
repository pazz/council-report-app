import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { claimNearby, deleteSpot } from '../data/store'
import { councillorsFor } from '../lib/councillors'
import { DAY_FROM, DAY_TO, evidence } from '../lib/evidence'
import { KIND_SHORT, ROUTES } from '../lib/kinds'
import { spotName } from '../lib/spotName'
import { dayLabel } from '../lib/when'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { Plate } from '../components/Plate'
import { SightingSheet } from '../components/SightingSheet'
import { Photo, Thumb } from '../components/Thumb'
import { Warning } from '../components/Warning'
import { ReportFlow } from './ReportFlow'
import type { Sighting, Spot } from '../types'

const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`
const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`

// A spot's page: what its photos show together, the photos themselves, chosen for a report, and the
// reports so far. With a step it is the report being made instead (ReportFlow).
export function SpotView({ id, step }: { id: string; step?: number }) {
  const spot = useLiveQuery(() => db.spots.get(id).then((s) => s ?? null), [id])
  const sightings = useLiveQuery(() => db.sightings.where('spotId').equals(id).reverse().sortBy('takenAt'), [id])
  const reports = useLiveQuery(() => db.reports.where('spotId').equals(id).sortBy('at'), [id])
  const [chosen, setChosen] = useState<Set<string>>() // undefined: all unreported photos
  const [openId, setOpenId] = useState<string>()
  const [showReported, setShowReported] = useState(false)
  const [details, setDetails] = useState(false)
  const gone = spot === null
  useEffect(() => {
    if (gone) location.replace('#/sightings') // deleted, or its making undone
  }, [gone])
  if (!spot || !sightings || !reports) return null

  const { title, postcode } = spotName(spot)
  const unreported = sightings.filter((s) => !s.reportedAt.length)
  const reported = sightings.filter((s) => s.reportedAt.length)
  const picked = chosen ?? new Set(unreported.map((s) => s.id))
  const batch = sightings.filter((s) => picked.has(s.id))
  const toggle = (sid: string) => setChosen(new Set(picked.has(sid) ? [...picked].filter((x) => x !== sid) : [...picked, sid]))

  if (step !== undefined)
    return <ReportFlow spot={spot} step={step} chosen={batch} all={sightings} reports={reports} onRecorded={() => setChosen(undefined)} />

  return (
    <section className={batch.length ? 'with-foot' : undefined}>
      <a className="back" href="#/sightings">
        <Icon name="left" />
        Sightings
      </a>
      <h1>{title}</h1>
      <p className="muted">{[postcode, spot.ward && `${spot.ward} ward`].filter(Boolean).join(', ')}</p>
      {spot.council && spot.council !== 'Liverpool' && <Warning>This spot is in {spot.council}, not Liverpool.</Warning>}

      {sightings.length > 0 && <Evidence sightings={sightings} open={unreported.length} />}

      <div className="section-head">
        <h2>Photos to report</h2>
        {unreported.length > 0 && (
          <span className="muted">
            {unreported.filter((s) => picked.has(s.id)).length} of {unreported.length} chosen
          </span>
        )}
      </div>
      {unreported.length > 0 ? (
        <div className="grid">
          {unreported.map((s) => (
            <Thumb key={s.id} s={s} selected={picked.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
          ))}
        </div>
      ) : (
        <p className="card empty">Nothing new to report. New photos within {spot.radius} m join this spot by themselves.</p>
      )}

      <div className="card lines">
        {reported.length > 0 && (
          <button type="button" className="line" onClick={() => setShowReported(true)}>
            <span>
              Already reported
              <small>{photos(reported.length)}, can be used again</small>
            </span>
            <span className="mini">
              {reported.slice(0, 2).map((s) => (
                <Photo key={s.id} s={s} />
              ))}
            </span>
            <Icon name="right" />
          </button>
        )}
        {[...reports].reverse().map((r) => (
          <div className="line" key={r.id}>
            <span>
              {KIND_SHORT[r.kind].label}
              <small>
                {dayLabel(new Date(r.at))}, {[r.route, ...(r.also ?? [])].map((x) => ROUTES[x]).join(' and ')},{' '}
                {photos(r.sightingIds.length)}
              </small>
            </span>
          </div>
        ))}
        <button type="button" className="line" onClick={() => setDetails(true)}>
          <span>
            Spot details and councillors
            <small>Name, {spot.radius} m radius, who gets the letter</small>
          </span>
          <Icon name="right" />
        </button>
      </div>

      {batch.length > 0 && (
        <div className="foot">
          <a className="button primary" href={`#/spot/${id}/report/1`}>
            Report {photos(batch.length)}
          </a>
        </div>
      )}

      {showReported && (
        <Dialog title="Already reported" onClose={() => setShowReported(false)}>
          <p className="hint">Choose any to include them in the next report, for example to the councillors after the council.</p>
          <div className="grid">
            {reported.map((s) => (
              <Thumb key={s.id} s={s} selected={picked.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </Dialog>
      )}
      {details && <Details spot={spot} onClose={() => setDetails(false)} />}
      {openId && <SightingSheet id={openId} onClose={() => setOpenId(undefined)} />}
    </section>
  )
}

// The case for doing something here: how many photos wait, plates seen again, and the time of day.
function Evidence({ sightings, open }: { sightings: Sighting[]; open: number }) {
  const { repeats, busiest, dots, levels } = evidence(sightings)
  return (
    <div className="card evidence">
      <div className="evidence-head">
        <p>
          <strong>{open}</strong> <span className="muted">to report</span>
        </p>
        <ul>
          {repeats.slice(0, 3).map(([reg, n]) => (
            <li key={reg}>
              <Plate reg={reg} /> seen {n === 2 ? 'twice' : `${n} times`}
            </li>
          ))}
          {repeats.length === 0 && <li className="muted">No plate seen twice yet</li>}
          <li>
            {busiest
              ? `${busiest.count} of ${sightings.length} between ${clock(busiest.hour)} and ${clock((busiest.hour + 1) % 24)}`
              : `${photos(sightings.length)} since ${dayLabel(new Date(sightings[sightings.length - 1].takenAt))}`}
          </li>
        </ul>
      </div>
      <div className="day" role="img" aria-label="The time of day of each photo" style={{ height: Math.max(26, levels * 15 + 8) }}>
        {dots.map((d) => (
          <i key={d.id} className={d.reported ? 'reported' : undefined} style={{ left: `${d.at}%`, bottom: 5 + d.level * 15 }} />
        ))}
      </div>
      <div className="hours" aria-hidden="true">
        {[DAY_FROM, (DAY_FROM + DAY_TO) / 2, DAY_TO].map((h) => (
          <span key={h}>{clock(h)}</span>
        ))}
      </div>
    </div>
  )
}

function Details({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const councillors = councillorsFor(spot.ward)
  const update = (changes: Partial<Spot>) => db.spots.update(spot.id, changes)
  return (
    <Dialog title="Spot details" onClose={onClose}>
      <label>
        Spot name
        <input defaultValue={spot.name} onChange={(e) => update({ name: e.target.value })} />
      </label>
      <label>
        Street
        <input defaultValue={spot.street} onChange={(e) => update({ street: e.target.value })} />
      </label>
      <div className="pair">
        <label>
          Postcode
          <input
            defaultValue={spot.postcode}
            autoCapitalize="characters"
            onChange={(e) => update({ postcode: e.target.value.toUpperCase() })}
          />
        </label>
        <label>
          Radius (m)
          <input
            type="number"
            min={10}
            defaultValue={spot.radius}
            onChange={(e) =>
              +e.target.value > 0 && update({ radius: +e.target.value }).then(() => claimNearby({ ...spot, radius: +e.target.value }))
            }
          />
        </label>
      </div>
      <p className="hint">
        Ward: {spot.ward || 'unknown'}. Council: {spot.council || 'unknown'}.
      </p>
      <h3>Ward councillors</h3>
      {councillors.length ? (
        <ul className="plain">
          {councillors.map((c) => (
            <li key={c.email}>
              {c.name} ({c.party})<small>{c.email}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">
          No councillors found for this ward. Find them at{' '}
          <a href="https://councillors.liverpool.gov.uk/mgMemberIndex.aspx">councillors.liverpool.gov.uk</a> and enter their addresses
          below.
        </p>
      )}
      <label>
        Email the report to
        <input
          defaultValue={spot.recipients || councillors.map((c) => c.email).join(', ')}
          onChange={(e) => update({ recipients: e.target.value })}
          inputMode="email"
        />
      </label>
      {/* Asked first, not undone afterwards: the spot's reports go with it. */}
      <button
        type="button"
        className="danger wide"
        onClick={() => confirm('Delete this spot and its list of reports? Its photos are kept.') && void deleteSpot(spot.id)}
      >
        <Icon name="trash" />
        Delete spot
      </button>
    </Dialog>
  )
}
