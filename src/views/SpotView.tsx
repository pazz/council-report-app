import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { claimNearby, deleteSpot, recordReport } from '../data/store'
import { councillorsFor, sameWard } from '../lib/councillors'
import { draft, photoName, signature } from '../lib/report'
import { readPref } from '../lib/prefs'
import { copy, shareFiles } from '../lib/share'
import { isNative, Report as ReportApp } from '../lib/native'
import { Thumb } from '../components/Thumb'
import { SightingSheet } from '../components/SightingSheet'
import type { Report as Kept, ReportKind, Risk, Route, Sighting, Spot } from '../types'
import {
  HIGHWAYS_PHONE,
  KIND_ORDER,
  KINDS,
  MARKINGS_FORM,
  PARKING_FORM,
  POLICE_REPORT,
  POTHOLE_MAP,
  RISK_ORDER,
  RISKS,
  suggestedKind,
  suggestedRisks,
} from '../lib/kinds'

const ROUTES: Record<Route, string> = {
  'council-form': 'council form',
  police: 'police',
  pothole: "council's pothole map",
  markings: 'road markings form',
  letter: 'letter to the councillors',
  other: 'marked as reported',
}

// A spot's page: its photos, chosen for a report; then what to report, who is at risk, and where
// it goes. Each report is kept, so later ones can cite it.
export function SpotView({ id }: { id: string }) {
  const spot = useLiveQuery(() => db.spots.get(id).then((s) => s ?? null), [id])
  const sightings = useLiveQuery(() => db.sightings.where('spotId').equals(id).sortBy('takenAt'), [id])
  const reports = useLiveQuery(() => db.reports.where('spotId').equals(id).sortBy('at'), [id])
  const [chosen, setChosen] = useState<Set<string>>() // undefined: all unreported photos
  const [kind, setKind] = useState<ReportKind>()
  const [asking, setAsking] = useState(false) // the kinds on show
  const [risks, setRisks] = useState<Risk[]>()
  const [openId, setOpenId] = useState<string>()
  if (spot === undefined || !sightings || !reports) return null
  if (!spot) return <p className="hint">This spot no longer exists.</p>

  const update = (changes: Partial<Spot>) => db.spots.update(id, changes)
  const unreported = sightings.filter((s) => !s.reportedAt.length)
  const reported = sightings.filter((s) => s.reportedAt.length)
  const picked = chosen ?? new Set(unreported.map((s) => s.id))
  const batch = sightings.filter((s) => picked.has(s.id))
  const councillors = councillorsFor(spot.ward)
  const toggle = (sid: string) => {
    setChosen(new Set(picked.has(sid) ? [...picked].filter((x) => x !== sid) : [...picked, sid]))
    setKind(undefined)
  }
  const atRisk = risks ?? suggestedRisks(spot)
  const tick = (r: Risk) =>
    setRisks(atRisk.includes(r) ? atRisk.filter((x) => x !== r) : RISK_ORDER.filter((x) => x === r || atRisk.includes(x)))
  const reset = () => {
    setChosen(undefined)
    setKind(undefined)
    setAsking(false)
  }
  const photosText = (n: number) => `${n} photo${n === 1 ? '' : 's'}`

  return (
    <section>
      <p>
        <a href="#/sightings">← Sightings</a>
      </p>
      <h1>{spot.name}</h1>
      <p className="hint">
        {photosText(sightings.length)}
        {sightings[0] && ` since ${new Date(sightings[0].takenAt).toLocaleDateString('en-GB')}`}, {unreported.length} unreported. New photos
        within {spot.radius} m join this spot by themselves.
      </p>
      {spot.council && spot.council !== 'Liverpool' && <p className="warn">This spot is in {spot.council}, not Liverpool.</p>}

      <h2>Photos</h2>
      {unreported.length > 0 ? (
        <>
          <p className="hint">Tap photos to choose them for a report; the i button opens one</p>
          <div className="grid">
            {unreported.map((s) => (
              <Thumb key={s.id} s={s} selected={picked.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </>
      ) : (
        <p>Nothing new to report.</p>
      )}
      {reported.length > 0 && (
        <details>
          <summary>Already reported ({reported.length})</summary>
          <p className="hint">These can go into another report too, for example to the councillors after the council.</p>
          <div className="grid">
            {reported.map((s) => (
              <Thumb key={s.id} s={s} selected={picked.has(s.id)} onSelect={() => toggle(s.id)} onOpen={() => setOpenId(s.id)} />
            ))}
          </div>
        </details>
      )}

      {batch.length > 0 && !kind && !asking && (
        <button type="button" className="primary big" onClick={() => setAsking(true)}>
          Report {photosText(batch.length)}…
        </button>
      )}
      {batch.length > 0 && !kind && asking && (
        <div className="kinds">
          <h2>What to report?</h2>
          {[suggestedKind(spot), ...KIND_ORDER.filter((k) => k !== suggestedKind(spot))].map((k, i) => (
            <button
              type="button"
              key={k}
              className={i === 0 ? 'primary' : undefined}
              onClick={() => {
                setKind(k)
                setAsking(false)
              }}
            >
              {KINDS[k].label}
            </button>
          ))}
        </div>
      )}
      {batch.length > 0 && kind && (
        <>
          <div className="group-head">
            <h2>
              {KINDS[kind].label}: {photosText(batch.length)}
            </h2>
            <button type="button" className="small" onClick={() => (setKind(undefined), setAsking(true))}>
              Change
            </button>
          </div>
          <fieldset className="risks">
            <legend>Who is put at risk?</legend>
            {RISK_ORDER.map((r) => (
              <label className="check" key={r}>
                <input type="checkbox" checked={atRisk.includes(r)} onChange={() => tick(r)} />
                {RISKS[r][0].toUpperCase() + RISKS[r].slice(1)}
              </label>
            ))}
          </fieldset>
          <Report
            // Rebuilt (dropping hand edits) whenever anything the draft is made from changes.
            key={[
              kind,
              atRisk.join(),
              spot.name,
              spot.street,
              spot.postcode,
              sightings.length,
              reports.length,
              ...batch.map((s) => `${s.id}/${s.reg ?? ''}/${s.takenAt}`),
            ].join('|')}
            spot={spot}
            kind={kind}
            risks={atRisk}
            batch={batch}
            all={sightings}
            earlier={reports.filter((r) => r.kind === kind)}
            councillors={councillors.map((c) => c.name)}
            onDone={reset}
          />
        </>
      )}

      {reports.length > 0 && (
        <>
          <h2>Reports</h2>
          <ul className="reports">
            {[...reports].reverse().map((r) => (
              <li key={r.id}>
                {new Date(r.at).toLocaleDateString('en-GB')}: {KINDS[r.kind].label}, {ROUTES[r.route]} ({photosText(r.sightingIds.length)})
              </li>
            ))}
          </ul>
        </>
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

interface ReportProps {
  spot: Spot
  kind: ReportKind
  risks: Risk[]
  batch: Sighting[]
  all: Sighting[]
  earlier: Kept[]
  councillors: string[]
  onDone: () => void
}

function Report({ spot, kind, risks, batch, all, earlier, councillors, onDone }: ReportProps) {
  const name = readPref('name')
  const email = readPref('email')
  const postcode = readPref('postcode')
  const homeWard = readPref('homeWard')
  // Signed with your postcode, saying so when you live in the councillors' own ward.
  const local = sameWard(homeWard, spot.ward)
  // Edits are kept until the selection changes (the parent remounts this with a new key).
  const [text, setText] = useState(() =>
    draft({ kind, spot, batch, all, risks, earlier, signature: signature(name, postcode, local), councillors }),
  )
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
  // Keeps the report (the photos count as reported) and starts afresh.
  const record = async (route: Route) => {
    await recordReport(
      spot,
      kind,
      route,
      batch.map((s) => s.id),
      risks,
    )
    onDone()
  }
  const parking = kind === 'parking'

  // In the app: a council or police page without fields the app knows (a map, several steps), with the
  // description on the clipboard and the photos attached when the page asks for them.
  const openPage = async (url: string, hint: string, route: Route) => {
    const { writeShared } = await import('../lib/nativeFiles')
    await copy(text.what)
    const { submitted } = await ReportApp.councilForm({ url, fields: [], files: await writeShared(files()), hint })
    if (submitted && confirm(`Sent. Keep this as a report of ${photos}?`)) await record(route)
  }
  // In the browser: the page in a new tab; the description to paste, the photos saved to attach.
  const pageButton = (url: string, label: string, hint: string, route: Route) =>
    isNative ? (
      <button type="button" className="primary" onClick={() => openPage(url, hint, route).catch(fail)}>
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
    if (submitted && confirm(`The council has the report. Keep it as a report of ${photos}?`)) await record('council-form')
  }
  const emailLetter = async () => {
    const { writeShared } = await import('../lib/nativeFiles')
    const to = recipients.split(/[,;\s]+/).filter(Boolean)
    await ReportApp.email({ to, cc, subject: text.subject, text: text.letter, files: await writeShared(files()) })
    // The email app can't say whether it was sent: ask when back.
    if (confirm(`Did you send the letter? Then it is kept as a report of ${photos}.`)) await record('letter')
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
          {batch.length === 1 ? 'When' : 'Times and days when it is worst'}
          <textarea rows={2} value={text.when} onChange={(e) => setText({ ...text, when: e.target.value })} />
        </label>
      )}

      {kind === 'driver' && (
        <>
          <h3>Merseyside Police</h3>
          {pageButton(
            POLICE_REPORT,
            'Report it to the police',
            'Choose to report a road traffic incident. The description is copied: paste it in. The photos are attached when the form asks for them.',
            'police',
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
            'pothole',
          )}
          <p className="hint">
            The council repairs damage on cycle paths deeper than 2.5 cm (4 cm on roads). Worn paint instead?{' '}
            {isNative ? (
              <button
                type="button"
                className="link"
                onClick={() => openPage(MARKINGS_FORM, 'The description is copied: paste it in.', 'markings').catch(fail)}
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
            'markings',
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
        onClick={() => confirm(`Keep this as a report of ${photos}, sent some other way?`) && record('other')}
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
