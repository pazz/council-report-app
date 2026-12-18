import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { claimNearby, deleteSpot, markReported } from '../data/store'
import { councillorsFor } from '../lib/councillors'
import { draft, photoName } from '../lib/report'
import { readPref } from '../lib/prefs'
import { copy, shareFiles } from '../lib/share'
import { Thumb } from '../components/Thumb'
import { SightingSheet } from '../components/SightingSheet'
import type { Sighting, Spot } from '../types'

export const COUNCIL_FORM = 'https://liverpool.gov.uk/contact-us/streets-and-roads/report-problem-parking/'

export function SpotView({ id }: { id: string }) {
  const spot = useLiveQuery(() => db.spots.get(id).then((s) => s ?? null), [id])
  const sightings = useLiveQuery(() => db.sightings.where('spotId').equals(id).sortBy('takenAt'), [id])
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string>()
  if (spot === undefined || !sightings) return null
  if (!spot) return <p className="hint">This spot no longer exists.</p>

  const update = (changes: Partial<Spot>) => db.spots.update(id, changes)
  const unreported = sightings.filter((s) => !s.reportedAt.length)
  const batch = unreported.filter((s) => !excluded.has(s.id))
  const councillors = councillorsFor(spot.ward)
  const toggle = (sid: string) => setExcluded((old) => new Set(old.has(sid) ? [...old].filter((x) => x !== sid) : [...old, sid]))
  const reports = new Map<string, number>()
  for (const s of sightings) for (const d of s.reportedAt) reports.set(d, (reports.get(d) ?? 0) + 1)

  return (
    <section>
      <p>
        <a href="#/sightings">← Sightings</a>
      </p>
      <label>
        Spot name
        <input value={spot.name} onChange={(e) => update({ name: e.target.value })} />
      </label>
      <div className="row">
        <label>
          Street
          <input value={spot.street} onChange={(e) => update({ street: e.target.value })} />
        </label>
        <label>
          Postcode
          <input value={spot.postcode} onChange={(e) => update({ postcode: e.target.value.toUpperCase() })} />
        </label>
        <label>
          Radius (m)
          <input
            type="number"
            min={10}
            value={spot.radius}
            onChange={(e) =>
              +e.target.value > 0 && update({ radius: +e.target.value }).then(() => claimNearby({ ...spot, radius: +e.target.value }))
            }
          />
        </label>
      </div>
      <p className="hint">
        Ward: {spot.ward || 'unknown'} · Council: {spot.council || 'unknown'}
      </p>
      {spot.council && spot.council !== 'Liverpool' && <p className="warn">This spot is in {spot.council}, not Liverpool.</p>}
      <p>
        {sightings.length} sightings since {sightings[0] ? new Date(sightings[0].takenAt).toLocaleDateString('en-GB') : '–'},{' '}
        {unreported.length} unreported.
        {[...reports].map(([d, n]) => (
          <span key={d}>
            {' '}
            Reported {n} on {d}.
          </span>
        ))}
      </p>

      <h2>Ward councillors</h2>
      {councillors.length ? (
        <ul>
          {councillors.map((c) => (
            <li key={c.email}>
              {c.name} ({c.party}), {c.email}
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
          value={spot.recipients || councillors.map((c) => c.email).join(', ')}
          onChange={(e) => update({ recipients: e.target.value })}
          inputMode="email"
        />
      </label>

      <h2>Report {batch.length} unreported</h2>
      <div className="grid">
        {unreported.map((s) => (
          <Thumb key={s.id} s={s} selected={!excluded.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
        ))}
      </div>
      {batch.length > 0 && (
        <Report
          key={batch.map((s) => s.id).join()}
          spot={spot}
          batch={batch}
          all={sightings}
          councillors={councillors.map((c) => c.name)}
        />
      )}

      <h2>Already reported</h2>
      <div className="grid">
        {sightings
          .filter((s) => s.reportedAt.length)
          .map((s) => (
            <Thumb key={s.id} s={s} onOpen={() => setOpenId(s.id)} />
          ))}
      </div>
      <button
        type="button"
        className="danger"
        onClick={() => confirm('Delete this spot? Its photos are kept.') && deleteSpot(id).then(() => (location.hash = '#/sightings'))}
      >
        Delete spot
      </button>
      {openId && <SightingSheet id={openId} onClose={() => setOpenId(undefined)} />}
    </section>
  )
}

function Report({ spot, batch, all, councillors }: { spot: Spot; batch: Sighting[]; all: Sighting[]; councillors: string[] }) {
  const name = readPref('name')
  const email = readPref('email')
  // Edits are kept until the selection changes (the parent remounts this with a new key).
  const [text, setText] = useState(() => draft(spot, batch, all, name || '[your name]', councillors))
  const [note, setNote] = useState('')
  const files = () => batch.map((s, i) => new File([s.photo], photoName(s, i), { type: s.photo.type }))
  const recipients =
    spot.recipients ||
    councillorsFor(spot.ward)
      .map((c) => c.email)
      .join(', ')
  const done = (msg: string) => {
    setNote(msg)
    setTimeout(() => setNote(''), 2500)
  }
  const fail = (e: Error) => done('Could not share: ' + e.message)

  return (
    <div className="report">
      <label>
        How and when restrictions are ignored
        <textarea rows={10} value={text.what} onChange={(e) => setText({ ...text, what: e.target.value })} />
      </label>
      <label>
        Times and days when it is worst
        <textarea rows={2} value={text.when} onChange={(e) => setText({ ...text, when: e.target.value })} />
      </label>

      <h3>Council form</h3>
      {!(name && email) && (
        <p className="warn">
          Enter your name and email in <a href="#/settings">Settings</a> first.
        </p>
      )}
      <ol className="steps">
        <li>
          <button type="button" onClick={() => shareFiles(files()).then((ok) => ok && done('Photos ready'), fail)}>
            Save the {batch.length} photos
          </button>{' '}
          so the form can attach them.
        </li>
        <li>
          <a href={COUNCIL_FORM} target="_blank" rel="noreferrer">
            Open the council form
          </a>{' '}
          and paste each field:
          <div className="row">
            <CopyButton onDone={done} label="Name" value={name} />
            <CopyButton onDone={done} label="Email" value={email} />
            <CopyButton onDone={done} label="Street" value={spot.street} />
            <CopyButton onDone={done} label="Postcode" value={spot.postcode} />
            <CopyButton onDone={done} label="How and when" value={text.what} />
            <CopyButton onDone={done} label="Times and days" value={text.when} />
          </div>
        </li>
        <li>Attach the photos, check, and press Submit yourself.</li>
      </ol>

      <h3>Email the ward councillors</h3>
      <label>
        Letter
        <textarea rows={12} value={text.letter} onChange={(e) => setText({ ...text, letter: e.target.value })} />
      </label>
      <div className="row">
        <CopyButton onDone={done} label="Addresses" value={recipients} />
        <button
          type="button"
          className="primary"
          onClick={() => shareFiles(files(), { title: text.subject, text: text.letter }).then((ok) => ok && done('Shared'), fail)}
        >
          Share letter with photos
        </button>
        <a
          className="button"
          href={`mailto:${recipients}?subject=${encodeURIComponent(text.subject)}&body=${encodeURIComponent(text.letter)}`}
        >
          Email without photos
        </a>
      </div>
      <p className="hint">The share sheet cannot fill in the recipients: copy the addresses first and paste them into the email.</p>

      <button
        type="button"
        className="primary big"
        onClick={() => confirm(`Mark these ${batch.length} sightings as reported today?`) && markReported(batch.map((s) => s.id))}
      >
        Mark {batch.length} as reported
      </button>
      {note && (
        <p role="status" className="toast">
          {note}
        </p>
      )}
    </div>
  )
}

function CopyButton({ label, value, onDone }: { label: string; value: string; onDone: (msg: string) => void }) {
  return (
    <button type="button" onClick={() => copy(value).then(() => onDone(label + ' copied'))} disabled={!value}>
      Copy {label.toLowerCase()}
    </button>
  )
}
