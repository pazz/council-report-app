import { useEffect, useState, type ReactNode } from 'react'
import { addRoute, recordReport } from '../data/store'
import { councillorsFor, sameWard } from '../lib/councillors'
import { draft, photoName, signature, type Draft } from '../lib/report'
import { readPref } from '../lib/prefs'
import { copy, shareFiles } from '../lib/share'
import { isNative, Report as ReportApp } from '../lib/native'
import { spotName } from '../lib/spotName'
import { toast } from '../lib/toast'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { Warning } from '../components/Warning'
import type { Report, ReportKind, Risk, Route, Sighting, Spot } from '../types'
import {
  HIGHWAYS_PHONE,
  KIND_ORDER,
  KIND_SHORT,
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

const PASTE = 'The description is copied: paste it in. The photos are attached when the form asks for them.'

// The official place each kind goes to, besides the letter. hint: shown above the page in the app.
const OFFICIAL: Partial<Record<ReportKind, { route: Route; title: string; about: string; open: string; url: string; hint: string }>> = {
  parking: {
    route: 'council-form',
    title: 'Council parking form',
    about: 'Opens the form filled in, with the photos attached. Check it and press Submit yourself: it has a “not a robot” check.',
    open: 'Open the council form',
    url: PARKING_FORM,
    hint: '',
  },
  damage: {
    route: 'pothole',
    title: 'Council pothole map',
    about: `For damage deeper than 2.5 cm on cycle paths, 4 cm on roads. If it is an immediate danger, call ${HIGHWAYS_PHONE}.`,
    open: 'Open the council map',
    url: POTHOLE_MAP,
    hint: `Pick the place on the map. ${PASTE}`,
  },
  layout: {
    route: 'markings',
    title: 'Council road markings form',
    about: `For missing lines. Bus stops, lane widths and crossings are the council's decision, so there the letter matters most. Lights out: call ${HIGHWAYS_PHONE}.`,
    open: 'Open the markings form',
    url: MARKINGS_FORM,
    hint: PASTE,
  },
  driver: {
    route: 'police',
    title: 'Merseyside Police',
    about: 'Report it within 10 days. They prefer video from a minute or two before, so keep the helmet camera’s recording of it.',
    open: 'Open the police report',
    url: POLICE_REPORT,
    hint: `Choose to report a road traffic incident. ${PASTE}`,
  },
}

const gaps = (text: string) => /\[[^\]]*\]/.test(text)
const count = (n: number) => `${n} photo${n === 1 ? '' : 's'}`

interface Props {
  spot: Spot
  step: number // 1 what happened, 2 who is at risk, 3 check and send; each is a route, so Back goes one step back
  chosen: Sighting[]
  all: Sighting[]
  reports: Report[]
  onRecorded: () => void
}

// Reporting a spot's photos. The report is kept as soon as it is sent to one place, and sending it
// to another adds that place to the same report; the page stays until Finish.
export function ReportFlow({ spot, step, chosen, all, reports, onRecorded }: Props) {
  // Fixed at the start: sending marks the photos as reported, which clears the choice on the spot's page.
  const [ids] = useState(() => chosen.map((s) => s.id))
  const [suggested] = useState(() => suggestedKind(spot))
  const [again] = useState(() => !!spot.lastKind)
  const [kind, setKind] = useState<ReportKind>(suggested)
  const [risks, setRisks] = useState<Risk[]>(() => suggestedRisks(spot))
  const [reportId, setReportId] = useState<string>()
  const [sent, setSent] = useState<Route[]>([])
  const [finished, setFinished] = useState(false)
  const [written, setWritten] = useState<{ key: string; text: Draft }>()
  const batch = all.filter((s) => ids.includes(s.id))

  // Opened in the middle (the app restarted here), or with nothing chosen: back to the spot.
  const [lost] = useState(() => step !== 1 || !chosen.length)
  useEffect(() => {
    if (lost) location.replace('#/spot/' + spot.id)
  }, [lost, spot.id])
  // Back from the finished page leaves the steps, too.
  useEffect(() => {
    if (finished && step < 3) history.go(-step)
  }, [finished, step])

  const name = readPref('name')
  const postcode = readPref('postcode')
  const homeWard = readPref('homeWard')
  // Signed with your postcode, saying so when you live in the councillors' own ward.
  const local = sameWard(homeWard, spot.ward)
  const councillors = councillorsFor(spot.ward)

  // Drafted on reaching the last step; edits are kept until something the draft is made from changes.
  const key = [kind, risks.join(), spot.name, spot.street, spot.postcode, ...batch.map((s) => `${s.id}/${s.reg ?? ''}/${s.takenAt}`)].join(
    '|',
  )
  if (step === 3 && !lost && written?.key !== key)
    setWritten({
      key,
      text: draft({
        kind,
        spot,
        batch,
        all,
        risks,
        earlier: reports.filter((r) => r.kind === kind && r.id !== reportId),
        signature: signature(name, postcode, local),
        councillors: councillors.map((c) => c.name),
      }),
    })
  if (lost || (finished && step < 3)) return null

  const pickKind = (k: ReportKind) => {
    if (k === kind) return
    setKind(k)
    // Another kind is another report, even if this one was sent already.
    setReportId(undefined)
    setSent([])
  }
  const record = async (route: Route) => {
    if (reportId) await addRoute(reportId, route)
    else setReportId(await recordReport(spot, kind, route, ids, risks))
    setSent((old) => (old.includes(route) ? old : [...old, route]))
    onRecorded()
  }
  const finish = async () => {
    if (!sent.length) await record('other')
    setFinished(true)
  }

  if (finished)
    return (
      <Page title={spotName(spot).title} sub={count(ids.length)} back="Close" onBack={() => history.go(-3)}>
        <div className="finished">
          <Icon name="done" />
          <h1>{count(ids.length)} reported</h1>
          <p className="muted">They stay in this spot, so the next report can mention them.</p>
        </div>
        <Foot>
          <button type="button" className="primary" onClick={() => history.go(-3)}>
            Back to the spot
          </button>
        </Foot>
      </Page>
    )

  return (
    <Page
      title={spotName(spot).title}
      sub={count(ids.length)}
      step={step}
      back={step === 1 ? 'Close' : 'Back'}
      onBack={() => history.back()}
    >
      {step === 1 && (
        <>
          <h1>What happened?</h1>
          {[suggested, ...KIND_ORDER.filter((k) => k !== suggested)].map((k) => (
            <button
              type="button"
              className={'option' + (kind === k ? ' selected' : '')}
              key={k}
              aria-pressed={kind === k}
              onClick={() => pickKind(k)}
            >
              <span>
                {KIND_SHORT[k].label}
                {k === suggested && again ? (
                  <small>Same as last time here</small>
                ) : (
                  KIND_SHORT[k].covers && <small>{KIND_SHORT[k].covers}</small>
                )}
              </span>
              <span className="mark">
                <Icon name="check" />
              </span>
            </button>
          ))}
        </>
      )}
      {step === 2 && (
        <>
          <h1>Who is put at risk?</h1>
          {RISK_ORDER.map((r) => (
            <label className={'option' + (risks.includes(r) ? ' selected' : '')} key={r}>
              <span>{RISKS[r][0].toUpperCase() + RISKS[r].slice(1)}</span>
              <input
                type="checkbox"
                checked={risks.includes(r)}
                onChange={() => setRisks(RISK_ORDER.filter((x) => (x === r ? !risks.includes(r) : risks.includes(x))))}
              />
              <span className="mark square">
                <Icon name="check" />
              </span>
            </label>
          ))}
        </>
      )}
      {step < 3 && (
        <Foot>
          <a className="button primary" href={`#/spot/${spot.id}/report/${step + 1}`}>
            Next
          </a>
        </Foot>
      )}
      {step === 3 && written && (
        <Send
          spot={spot}
          kind={kind}
          batch={batch}
          text={written.text}
          onText={(changes) => setWritten({ key: written.key, text: { ...written.text, ...changes } })}
          sent={sent}
          record={record}
          finish={finish}
        />
      )}
    </Page>
  )
}

interface PageProps {
  title: string
  sub: string
  step?: number
  back: string
  onBack: () => void
  children: ReactNode
}

function Page({ title, sub, step, back, onBack, children }: PageProps) {
  return (
    <section className="flow with-foot">
      <header>
        <button type="button" className="round" aria-label={back} onClick={onBack}>
          <Icon name={back === 'Back' ? 'left' : 'x'} />
        </button>
        <p>
          <strong>{title}</strong>
          <small>{sub}</small>
        </p>
        {step && (
          <div className="progress" role="img" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((i) => (
              <i key={i} className={i <= step ? 'on' : undefined} />
            ))}
          </div>
        )}
      </header>
      {children}
    </section>
  )
}

const Foot = ({ children }: { children: ReactNode }) => <div className="foot low">{children}</div>

interface SendProps {
  spot: Spot
  kind: ReportKind
  batch: Sighting[]
  text: Draft
  onText: (changes: Partial<Draft>) => void
  sent: Route[]
  record: (route: Route) => Promise<void>
  finish: () => Promise<void>
}

// The last step: the places this report goes to, each with its text and whether it was sent.
function Send({ spot, kind, batch, text, onText, sent, record, finish }: SendProps) {
  const [editing, setEditing] = useState<'report' | 'letter'>()
  const [copyMine, setCopyMine] = useState(true)
  const name = readPref('name')
  const email = readPref('email')
  const homeWard = readPref('homeWard')
  const parking = kind === 'parking'
  const official = OFFICIAL[kind]
  const letter = KINDS[kind].letter

  const councillors = councillorsFor(spot.ward)
  const recipients = spot.recipients || councillors.map((c) => c.email).join(', ')
  // About a spot outside your ward, your own councillors get a copy (unless already addressed).
  const mine = sameWard(homeWard, spot.ward) ? [] : councillorsFor(homeWard).filter((c) => !recipients.includes(c.email))
  const cc = copyMine ? mine.map((c) => c.email) : []

  const files = () => batch.map((s, i) => new File([s.photo], photoName(s, i), { type: s.photo.type }))
  const photos = batch.length === 1 ? 'the photo' : `the ${batch.length} photos`
  const fail = (e: Error) => toast('That did not work: ' + e.message)
  const shared = (how: 'shared' | 'saved' | 'cancelled') =>
    how === 'saved' && toast(`${batch.length === 1 ? 'The photo is' : `The ${batch.length} photos are`} in Downloads: attach from there.`)

  // In the app: the council's or the police's page in its own window. The parking form is filled in;
  // for the others the description is on the clipboard, and the photos are attached when asked for.
  const openOfficial = async (route: Route, url: string, hint: string) => {
    const { writeShared } = await import('../lib/nativeFiles')
    const attached = await writeShared(files())
    if (route !== 'council-form') await copy(text.what)
    const { submitted } =
      route === 'council-form'
        ? await ReportApp.councilForm({
            fields: [
              ['Your name', name],
              ['Your email address', email],
              ['Name of street', spot.street],
              ['Postcode of street', spot.postcode],
              ['Tell us how and when', text.what],
              ['Times and days', text.when],
            ],
            files: attached,
          })
        : await ReportApp.councilForm({ url, fields: [], files: attached, hint })
    if (submitted && confirm(`It looks sent. Keep it as a report of ${photos}?`)) await record(route)
  }
  const emailLetter = async () => {
    const { writeShared } = await import('../lib/nativeFiles')
    const to = recipients.split(/[,;\s]+/).filter(Boolean)
    await ReportApp.email({ to, cc, subject: text.subject, text: text.letter, files: await writeShared(files()) })
    // The email app can't say whether it was sent: ask when back.
    if (confirm(`Did you send the letter? Then it is kept as a report of ${photos}.`)) await record('letter')
  }

  // Red for the next place to send it to, and for Finish once all are done.
  const officialSent = !!official && (sent.includes(official.route) || (kind === 'damage' && sent.includes('markings')))
  const next = official && !officialSent ? 'official' : letter && !sent.includes('letter') ? 'letter' : undefined

  return (
    <>
      <h1>Check and send</h1>
      {official && (
        <Place title={official.title} sent={officialSent} onSent={() => record(official.route).catch(fail)}>
          <p className="muted">
            {isNative || !parking ? official.about : 'Copy each field into the form, attach the photos, and press Submit yourself.'}
          </p>
          <Preview text={text.what} onEdit={() => setEditing('report')} />
          {parking && !(name && email) && (
            <Warning>
              Enter your name and email in <a href="#/settings">Settings</a> first.
            </Warning>
          )}
          {isNative ? (
            <button
              type="button"
              className="primary wide"
              onClick={() => openOfficial(official.route, official.url, official.hint).catch(fail)}
            >
              {official.open}
            </button>
          ) : (
            <>
              <a className="button primary wide" href={official.url} target="_blank" rel="noreferrer">
                {official.open}
              </a>
              <div className="copies">
                <button type="button" onClick={() => shareFiles(files()).then(shared, fail)}>
                  Save the photos
                </button>
                {parking && <CopyButton label="Name" value={name} />}
                {parking && <CopyButton label="Email" value={email} />}
                {parking && <CopyButton label="Street" value={spot.street} />}
                {parking && <CopyButton label="Postcode" value={spot.postcode} />}
                <CopyButton label={parking ? 'How and when' : 'Description'} value={text.what} />
                {parking && <CopyButton label="Times and days" value={text.when} />}
              </div>
            </>
          )}
          {kind === 'damage' &&
            (isNative ? (
              <button type="button" className="quiet" onClick={() => openOfficial('markings', MARKINGS_FORM, PASTE).catch(fail)}>
                Worn paint instead? Road markings form
              </button>
            ) : (
              <a className="quiet" href={MARKINGS_FORM} target="_blank" rel="noreferrer">
                Worn paint instead? Road markings form
              </a>
            ))}
        </Place>
      )}
      {letter && (
        <Place title="Email the councillors" sent={sent.includes('letter')} onSent={() => record('letter').catch(fail)}>
          <p className="muted">
            {!recipients
              ? 'No councillors are known for this spot. Add their addresses under Spot details.'
              : isNative
                ? `Opens your email app with the letter and ${photos} in place, to ${councillors.map((c) => c.name).join(', ') || recipients}.`
                : 'The share sheet cannot fill in the recipients: copy the addresses first and paste them into the email.'}
          </p>
          <Preview text={text.letter} onEdit={() => setEditing('letter')} />
          {mine.length > 0 && (
            <label className="tickline">
              <input type="checkbox" checked={copyMine} onChange={(e) => setCopyMine(e.target.checked)} />
              <span>
                Copy to your own councillors ({homeWard}): {mine.map((c) => c.name.replace(/^Councillor\s+/i, '')).join(', ')}
              </span>
            </label>
          )}
          {isNative ? (
            <button
              type="button"
              className={next === 'letter' ? 'primary wide' : 'wide'}
              onClick={() => emailLetter().catch(fail)}
              disabled={!recipients}
            >
              Open the email
            </button>
          ) : (
            <>
              <button
                type="button"
                className={next === 'letter' ? 'primary wide' : 'wide'}
                onClick={() => shareFiles(files(), { title: text.subject, text: text.letter }).then(shared, fail)}
              >
                Share letter with photos
              </button>
              <div className="copies">
                <CopyButton label="Addresses" value={recipients} />
                <a
                  className="button"
                  href={`mailto:${recipients}?${cc.length ? `cc=${cc.join(',')}&` : ''}subject=${encodeURIComponent(text.subject)}&body=${encodeURIComponent(text.letter)}`}
                >
                  Email without photos
                </a>
              </div>
            </>
          )}
        </Place>
      )}
      <Foot>
        {sent.length ? (
          <button type="button" className={next ? undefined : 'primary'} onClick={() => finish().catch(fail)}>
            {next === 'letter' ? 'Finish without the letter' : next ? 'Finish with only the letter' : 'Finish'}
          </button>
        ) : (
          <button
            type="button"
            className="quiet centred"
            onClick={() => confirm(`Keep this as a report of ${photos}, sent some other way?`) && void finish().catch(fail)}
          >
            Sent another way? Mark as reported
          </button>
        )}
      </Foot>

      {editing === 'report' && (
        <Dialog title="The report" onClose={() => setEditing(undefined)}>
          <label>
            {parking ? 'How and when restrictions are ignored' : 'What happened'}
            <textarea rows={12} value={text.what} onChange={(e) => onText({ what: e.target.value })} />
          </label>
          {parking && (
            <label>
              {batch.length === 1 ? 'When' : 'Times and days when it is worst'}
              <textarea rows={3} value={text.when} onChange={(e) => onText({ when: e.target.value })} />
            </label>
          )}
        </Dialog>
      )}
      {editing === 'letter' && (
        <Dialog title="The letter" onClose={() => setEditing(undefined)}>
          <label>
            Letter
            <textarea rows={16} value={text.letter} onChange={(e) => onText({ letter: e.target.value })} />
          </label>
        </Dialog>
      )}
    </>
  )
}

// One place the report goes to. Once sent, only its name is left.
function Place({ title, sent, onSent, children }: { title: string; sent: boolean; onSent: () => void; children: ReactNode }) {
  return (
    <div className="card pad destination">
      <div className="section-head">
        <h2>{title}</h2>
        {sent ? (
          <span className="sent">
            <Icon name="done" />
            Sent
          </span>
        ) : (
          // For when the app can't tell: the police site, or a form sent in the browser.
          <button type="button" className="quiet" aria-label={`Mark as sent: ${title}`} onClick={onSent}>
            Mark as sent
          </button>
        )}
      </div>
      {!sent && children}
    </div>
  )
}

function Preview({ text, onEdit }: { text: string; onEdit: () => void }) {
  return (
    <>
      <p className="preview">{text}</p>
      {gaps(text) && <Warning>Fill in or delete the parts in [square brackets].</Warning>}
      <button type="button" className="quiet" onClick={onEdit}>
        Read and edit
      </button>
    </>
  )
}

function CopyButton({ label, value }: { label: string; value: string }) {
  return (
    <button type="button" onClick={() => copy(value).then(() => toast(label + ' copied'))} disabled={!value}>
      Copy {label.toLowerCase()}
    </button>
  )
}
