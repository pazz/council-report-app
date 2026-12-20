import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { claimNearby, deleteSpot, markReported } from '../data/store'
import { councillorsFor, sameWard } from '../lib/councillors'
import { draft, photoName, signature } from '../lib/report'
import { readPref } from '../lib/prefs'
import { copy, shareFiles } from '../lib/share'
import { isNative, Report as ReportApp } from '../lib/native'
import { Thumb } from '../components/Thumb'
import { SightingSheet } from '../components/SightingSheet'
import type { Sighting, Spot, SpotKind } from '../types'
import { HIGHWAYS_PHONE, KINDS, MARKINGS_FORM, PARKING_FORM, POLICE_REPORT, POTHOLE_MAP, kindOf } from '../lib/kinds'

export function SpotView({ id }: { id: string }) {
  const spot = useLiveQuery(() => db.spots.get(id).then((s) => s ?? null), [id])
  const sightings = useLiveQuery(() => db.sightings.where('spotId').equals(id).sortBy('takenAt'), [id])
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string>()
  if (spot === undefined || !sightings) return null
  if (!spot) return <p className="hint">This spot no longer exists.</p>

  const update = (changes: Partial<Spot>) => db.spots.update(id, changes)
  const unreported = sightings.filter((s) => !s.reportedAt.length)
  const reported = sightings.filter((s) => s.reportedAt.length)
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
      <h1>{spot.name}</h1>
      <p className="hint">
        {sightings.length} sighting{sightings.length === 1 ? '' : 's'}
        {sightings[0] && ` since ${new Date(sightings[0].takenAt).toLocaleDateString('en-GB')}`}, {unreported.length} unreported.
        {[...reports].map(([d, n]) => ` Reported ${n} on ${d}.`).join('')}
      </p>
      {spot.council && spot.council !== 'Liverpool' && <p className="warn">This spot is in {spot.council}, not Liverpool.</p>}
      <label>
        What is it?
        <select
          value={kindOf(spot)}
          onChange={(e) => {
            const kind = e.target.value as SpotKind
            void update({ kind }).then(() => claimNearby({ ...spot, kind }))
          }}
        >
          {(Object.keys(KINDS) as SpotKind[]).map((k) => (
            <option key={k} value={k}>
              {KINDS[k].label}
            </option>
          ))}
        </select>
      </label>
      {KINDS[kindOf(spot)].oneOff && <p className="hint">A single occasion: photos taken here later do not join it.</p>}

      {unreported.length === 0 ? (
        <p>Nothing new to report. New photos taken within {spot.radius} m join this spot by themselves.</p>
      ) : (
        <>
          <h2>
            Report {batch.length} of {unreported.length} unreported
          </h2>
          <p className="hint">Tap photos to leave them out; the i button opens one</p>
          <div className="grid">
            {unreported.map((s) => (
              <Thumb key={s.id} s={s} selected={!excluded.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </>
      )}
      {batch.length > 0 && (
        <Report
          // Rebuilt (dropping hand edits) whenever anything the draft is made from changes.
          key={[
            spot.kind,
            spot.name,
            spot.street,
            spot.postcode,
            sightings.length,
            ...batch.map((s) => `${s.id}/${s.reg ?? ''}/${s.takenAt}`),
          ].join('|')}
          spot={spot}
          batch={batch}
          all={sightings}
          councillors={councillors.map((c) => c.name)}
        />
      )}

      {reported.length > 0 && (
        <details>
          <summary>Already reported ({reported.length})</summary>
          <div className="grid">
            {reported.map((s) => (
              <Thumb key={s.id} s={s} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </details>
      )}

      <details>
        <summary>Spot details and councillors</summary>
        <label>
          Spot name
          <input defaultValue={spot.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <div className="row">
          <label>
            Street
            <input defaultValue={spot.street} onChange={(e) => update({ street: e.target.value })} />
          </label>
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
          Ward: {spot.ward || 'unknown'} · Council: {spot.council || 'unknown'}
        </p>
        <h3>Ward councillors</h3>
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
            defaultValue={spot.recipients || councillors.map((c) => c.email).join(', ')}
            onChange={(e) => update({ recipients: e.target.value })}
            inputMode="email"
          />
        </label>
        <button
          type="button"
          className="danger"
          onClick={() => confirm('Delete this spot? Its photos are kept.') && deleteSpot(id).then(() => (location.hash = '#/sightings'))}
        >
          Delete spot
        </button>
      </details>
      {openId && <SightingSheet id={openId} onClose={() => setOpenId(undefined)} />}
    </section>
  )
}

function Report({ spot, batch, all, councillors }: { spot: Spot; batch: Sighting[]; all: Sighting[]; councillors: string[] }) {
  const name = readPref('name')
  const email = readPref('email')
  const postcode = readPref('postcode')
  const homeWard = readPref('homeWard')
  // Signed with your postcode, saying so when you live in the councillors' own ward.
  const local = sameWard(homeWard, spot.ward)
  // Edits are kept until the selection changes (the parent remounts this with a new key).
  const [text, setText] = useState(() => draft(spot, batch, all, signature(name, postcode, local), councillors))
  const [note, setNote] = useState('')
  const files = () => batch.map((s, i) => new File([s.photo], photoName(s, i), { type: s.photo.type }))
  const recipients =
    spot.recipients ||
    councillorsFor(spot.ward)
      .map((c) => c.email)
      .join(', ')
  // About a spot outside your ward, your own councillors get a copy (unless already addressed).
  const mine = local ? [] : councillorsFor(homeWard).filter((c) => !recipients.includes(c.email))
  const [copyMine, setCopyMine] = useState(true)
  const cc = copyMine ? mine.map((c) => c.email) : []
  const done = (msg: string) => {
    setNote(msg)
    setTimeout(() => setNote(''), 2500)
  }
  const fail = (e: Error) => done('Could not share: ' + e.message)
  const report = (how: 'shared' | 'saved' | 'cancelled') =>
    how === 'saved' && done(`The ${batch.length} photos are in Downloads: attach them from there.`)
  const photos = batch.length === 1 ? 'the photo' : `the ${batch.length} photos`
  const markAll = () => markReported(batch.map((s) => s.id))
  const kind = kindOf(spot)
  const parking = kind === 'lane-parking' || kind === 'one-parking'

  // In the app: a council or police page without fields the app knows (a map, several steps), with the
  // description on the clipboard and the photos attached when the page asks for them.
  const openPage = async (url: string, hint: string) => {
    const { writeShared } = await import('../lib/nativeFiles')
    await copy(text.what)
    const { submitted } = await ReportApp.councilForm({ url, fields: [], files: await writeShared(files()), hint })
    if (submitted && confirm(`Sent. Mark these ${batch.length} sightings as reported today?`)) await markAll()
  }
  // In the browser: the page in a new tab; the description to paste, the photos saved to attach.
  const pageButton = (url: string, label: string, hint: string) =>
    isNative ? (
      <button type="button" className="primary" onClick={() => openPage(url, hint).catch(fail)}>
        {label}
      </button>
    ) : (
      <div className="row">
        <a className="button primary" href={url} target="_blank" rel="noreferrer">
          {label}
        </a>
        <CopyButton onDone={done} label="Description" value={text.what} />
        <button type="button" onClick={() => shareFiles(files()).then(report, fail)}>
          Save the photos
        </button>
      </div>
    )

  // In the app: the council's form filled in on its own page, and the letter handed to the email app whole.
  const fillForm = async () => {
    const { writeShared } = await import('../lib/nativeFiles')
    const fields: [string, string][] = [
      ['Your name', name],
      ['Your email address', email],
      ['Name of street', spot.street],
      ['Postcode of street', spot.postcode],
      ['Tell us how and when', text.what],
      ['Times and days', text.when],
    ]
    const { submitted } = await ReportApp.councilForm({ fields, files: await writeShared(files()) })
    if (submitted && confirm(`The council has the report. Mark these ${batch.length} sightings as reported today?`)) await markAll()
  }
  const emailLetter = async () => {
    const { writeShared } = await import('../lib/nativeFiles')
    const to = recipients.split(/[,;\s]+/).filter(Boolean)
    await ReportApp.email({ to, cc, subject: text.subject, text: text.letter, files: await writeShared(files()) })
  }

  return (
    <div className="report">
      <label>
        {parking ? 'How and when restrictions are ignored' : 'What happened'}
        <textarea rows={10} value={text.what} onChange={(e) => setText({ ...text, what: e.target.value })} />
      </label>
      {/\[[^\]]*\]/.test(text.what) && <p className="warn">Fill in or delete the parts in [square brackets].</p>}
      {parking && (
        <label>
          {kind === 'one-parking' ? 'When' : 'Times and days when it is worst'}
          <textarea rows={2} value={text.when} onChange={(e) => setText({ ...text, when: e.target.value })} />
        </label>
      )}

      {kind === 'one-driving' && (
        <>
          <h3>Merseyside Police</h3>
          {pageButton(
            POLICE_REPORT,
            'Report it to the police',
            'Choose to report a road traffic incident. The description is copied: paste it in. The photos are attached when the form asks for them.',
          )}
          <p className="hint">
            The police want reports within 10 days, and prefer video from a minute or two before. Keep the helmet camera's recording of it.
          </p>
        </>
      )}
      {kind === 'damage' && (
        <>
          <h3>Council</h3>
          {pageButton(
            POTHOLE_MAP,
            "Report it on the council's map",
            'Pick the place on the map. The description is copied: paste it in. The photos are attached when the form asks for them.',
          )}
          <p className="hint">
            The council repairs damage on cycle paths deeper than 2.5 cm (4 cm on roads). Worn paint instead?{' '}
            {isNative ? (
              <button
                type="button"
                className="link"
                onClick={() => openPage(MARKINGS_FORM, 'The description is copied: paste it in.').catch(fail)}
              >
                Road markings form
              </button>
            ) : (
              <a href={MARKINGS_FORM} target="_blank" rel="noreferrer">
                Road markings form
              </a>
            )}
            . If it is an immediate danger, call {HIGHWAYS_PHONE}.
          </p>
        </>
      )}
      {kind === 'layout' && (
        <>
          <h3>Council</h3>
          {pageButton(
            MARKINGS_FORM,
            'Ask for new road markings',
            'The description is copied: paste it in. The photos are attached when the form asks for them.',
          )}
          <p className="hint">
            For a missing line, such as yellow lines where people park across the route: the council's road markings form also takes
            requests for new markings. Changes to the layout itself (a bus stop, a narrow lane, a new crossing with lights) are decided by
            the council, so the letter to the councillors below matters most. A fault, such as traffic lights out, goes by phone:{' '}
            {HIGHWAYS_PHONE}.
          </p>
        </>
      )}

      {parking && <h3>Council form</h3>}
      {parking && !(name && email) && (
        <p className="warn">
          Enter your name and email in <a href="#/settings">Settings</a> first.
        </p>
      )}
      {!parking ? null : isNative ? (
        <>
          <button type="button" className="primary" onClick={() => fillForm().catch(fail)}>
            Fill in the council form
          </button>
          <p className="hint">
            Opens the council's form with everything filled in and {photos} attached. Check it and press Submit yourself: the form has a
            "not a robot" check.
          </p>
        </>
      ) : (
        <ol className="steps">
          <li>
            <button type="button" onClick={() => shareFiles(files()).then(report, fail)}>
              Save the {batch.length} photos
            </button>{' '}
            so the form can attach them.
          </li>
          <li>
            <a href={PARKING_FORM} target="_blank" rel="noreferrer">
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
      )}

      {KINDS[kind].letter && (
        <>
          <h3>Email the ward councillors</h3>
          <label>
            Letter
            <textarea rows={12} value={text.letter} onChange={(e) => setText({ ...text, letter: e.target.value })} />
          </label>
          {mine.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={copyMine} onChange={(e) => setCopyMine(e.target.checked)} />
              Copy to your own councillors ({homeWard}): {mine.map((c) => c.name.replace(/^Councillor\s+/i, '')).join(', ')}
            </label>
          )}
          {isNative ? (
            <>
              <button type="button" className="primary" onClick={() => emailLetter().catch(fail)} disabled={!recipients}>
                Email the councillors
              </button>
              <p className="hint">Opens your email app (Thunderbird, Gmail…) with the addresses, subject, letter and {photos} in place.</p>
            </>
          ) : (
            <>
              <div className="row">
                <CopyButton onDone={done} label="Addresses" value={recipients} />
                <button
                  type="button"
                  className="primary"
                  onClick={() => shareFiles(files(), { title: text.subject, text: text.letter }).then(report, fail)}
                >
                  Share letter with photos
                </button>
                <a
                  className="button"
                  href={`mailto:${recipients}?${cc.length ? `cc=${cc.join(',')}&` : ''}subject=${encodeURIComponent(text.subject)}&body=${encodeURIComponent(text.letter)}`}
                >
                  Email without photos
                </a>
              </div>
              <p className="hint">The share sheet cannot fill in the recipients: copy the addresses first and paste them into the email.</p>
            </>
          )}
        </>
      )}

      <button
        type="button"
        className="primary big"
        onClick={() => confirm(`Mark these ${batch.length} sightings as reported today?`) && markAll()}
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
