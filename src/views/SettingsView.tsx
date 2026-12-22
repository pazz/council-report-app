import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { parseBackup, serialiseBackup } from '../data/backup'
import { download } from '../lib/download'
import { readPref, writePref } from '../lib/prefs'
import { CAMERA_NAMES, getCameraChoice, hasHelmetCamera, setCameraChoice, useHelmet, type CameraChoice } from '../lib/helmet'
import { Dc1, isNative, type LiveOptions } from '../lib/native'
import { wardOf, tidyPostcode } from '../lib/geo'
import { councillorsFor, councillorsUpdated } from '../lib/councillors'
import { dayLabel } from '../lib/when'
import { Icon } from '../components/Icon'
import { REMIND_AFTER, useUnsaved } from '../lib/backupReminder'

export function SettingsView() {
  const [name, setName] = useState(readPref('name'))
  const [email, setEmail] = useState(readPref('email'))
  const [postcode, setPostcode] = useState(readPref('postcode'))
  const [homeWard, setHomeWard] = useState(readPref('homeWard'))
  const [wardNote, setWardNote] = useState('')
  // Your ward, from your postcode: letters about a spot in it say so, others copy in your own councillors.
  const findWard = async () => {
    const pc = tidyPostcode(postcode)
    writePref('postcode', pc)
    setPostcode(pc)
    const ward = pc ? await wardOf(pc).catch(() => undefined) : ''
    if (ward === undefined) return setWardNote('Could not look up the ward now; try again later.')
    writePref('homeWard', ward)
    setHomeWard(ward)
    setWardNote(pc && !ward ? 'Postcode not found.' : '')
  }
  const mine = councillorsFor(homeWard)
  const listDate = councillorsUpdated()
  const [status, setStatus] = useState('')
  const [live, setLive] = useState<LiveOptions>()
  useEffect(() => {
    if (isNative) void Dc1.getLiveOptions().then(setLive)
  }, [])
  const setLiveOption = (o: Partial<LiveOptions>) => {
    setLive((old) => old && { ...old, ...o })
    void Dc1.setLiveOptions(o)
  }
  // Which helmet camera: by default whichever one's Wi-Fi is on.
  const helmet = useHelmet()
  const [choice, setChoice] = useState<CameraChoice>()
  useEffect(() => {
    if (hasHelmetCamera) void getCameraChoice().then(setChoice)
  }, [])
  const chooseCamera = (c: CameraChoice) => {
    setChoice(c)
    void setCameraChoice(c)
  }
  const [backupAt, setBackupAt] = useState(readPref('backupAt'))
  const unsaved = useUnsaved(backupAt)
  const usage = useLiveQuery(() => navigator.storage?.estimate?.() ?? Promise.resolve(undefined))

  const backup = async () => {
    setStatus('Preparing backup…')
    const blob = await serialiseBackup({
      spots: await db.spots.toArray(),
      sightings: await db.sightings.toArray(),
      reports: await db.reports.toArray(),
      details: { name: readPref('name'), email: readPref('email'), postcode: readPref('postcode'), homeWard: readPref('homeWard') },
    })
    try {
      // The time is in the name: Android won't let the app overwrite a file that an earlier
      // install of it saved, so a second backup on the same day after a reinstall failed.
      const now = new Date()
      const stamp = `${now.toLocaleDateString('en-CA')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
      await download(`council-report-backup-${stamp}.jsonl`, blob, blob.type)
      writePref('backupAt', new Date().toISOString())
      setBackupAt(readPref('backupAt'))
      setStatus(hasHelmetCamera ? 'Saved in Download.' : '')
    } catch (e) {
      setStatus('Could not save the backup: ' + (e as Error).message)
    }
  }

  const restore = async (file?: File) => {
    if (!file) return
    try {
      const data = await parseBackup(file)
      if (
        !confirm(`Replace everything on this phone with ${data.sightings.length} sightings and ${data.spots.length} spots from the backup?`)
      )
        return
      await db.transaction('rw', db.spots, db.sightings, db.reports, async () => {
        await db.spots.clear()
        await db.sightings.clear()
        await db.reports.clear()
        await db.spots.bulkAdd(data.spots)
        await db.sightings.bulkAdd(data.sightings)
        await db.reports.bulkAdd(data.reports)
      })
      // Your details too, where the backup has them (older backups don't).
      const d = data.details ?? {}
      for (const k of ['name', 'email', 'postcode', 'homeWard'] as const) if (d[k] !== undefined) writePref(k, d[k])
      setName(readPref('name'))
      setEmail(readPref('email'))
      setPostcode(readPref('postcode'))
      setHomeWard(readPref('homeWard'))
      setStatus('Restored.')
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  return (
    <section>
      <h1>Settings</h1>

      <div className="card pad">
        <h2>
          {unsaved ? `${unsaved} photo${unsaved === 1 ? '' : 's'} not backed up` : backupAt ? 'Everything is backed up' : 'No photos yet'}
        </h2>
        <p className={unsaved >= REMIND_AFTER ? 'hint warn' : 'hint'}>
          {unsaved >= REMIND_AFTER && <Icon name="warning" />}
          <span>
            {isNative
              ? 'Uninstalling the app deletes its photos.'
              : 'Photos live only in this browser. Clearing site data, or uninstalling the browser, deletes them.'}
            {backupAt && ` Last backup: ${dayLabel(new Date(backupAt))}.`}
            {usage?.usage !== undefined && ` In use: ${Math.round(usage.usage / 1e6)} MB.`}
          </span>
        </p>
        <button type="button" className={unsaved ? 'primary wide' : 'wide'} onClick={() => void backup()}>
          Back up now
        </button>
        <label className="quiet centred">
          Restore a backup
          {/* No accept filter in the app: Android's picker knows no type for .jsonl and greys the file out. */}
          <input
            type="file"
            accept={isNative ? undefined : '.jsonl,.json,application/json,application/x-ndjson'}
            hidden
            onChange={(e) => {
              void restore(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        {status && (
          <p role="status" className="status">
            {status}
          </p>
        )}
      </div>

      <h2>You</h2>
      <div className="card pad">
        <label>
          Your name
          <input value={name} autoComplete="name" onChange={(e) => (setName(e.target.value), writePref('name', e.target.value))} />
        </label>
        <label>
          Your email
          <input
            type="email"
            value={email}
            autoComplete="email"
            onChange={(e) => (setEmail(e.target.value), writePref('email', e.target.value))}
          />
        </label>
        <label>
          Your postcode
          <input value={postcode} autoComplete="postal-code" onChange={(e) => setPostcode(e.target.value)} onBlur={() => void findWard()} />
        </label>
        <p className="hint">
          {wardNote ||
            (homeWard
              ? `Your ward: ${homeWard}${mine.length ? ` (${mine.map((c) => c.name.replace(/^Councillor\s+/i, '')).join(', ')})` : ''}. About a spot elsewhere, your own councillors get a copy of the letter.`
              : 'With a postcode, your own councillors get a copy of letters about spots outside your ward.')}
        </p>
        <p className="hint">
          These fill in the council's forms and sign your letters. They stay on this phone. The council and councillors reply to your email.
        </p>
      </div>

      {(choice || live) && <h2>Helmet camera and live view</h2>}
      {(choice || live) && (
        <div className="card lines">
          {choice && (
            <label className="line">
              <span>
                Camera
                <small>
                  {helmet.status === 'connected' && helmet.kind
                    ? `Connected to the ${CAMERA_NAMES[helmet.kind]}${helmet.firmware ? ` (firmware ${helmet.firmware})` : ''}`
                    : helmet.status === 'connecting'
                      ? 'Looking for the camera…'
                      : 'Not connected'}
                </small>
              </span>
              <select value={choice} onChange={(e) => chooseCamera(e.target.value as CameraChoice)}>
                <option value="auto">Whichever is on</option>
                <option value="dc1">{CAMERA_NAMES.dc1}</option>
                <option value="h68">{CAMERA_NAMES.h68}</option>
              </select>
            </label>
          )}
          {live && (
            <>
              <label className="line">
                <span>Start in live view</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={live.startInLive}
                  onChange={(e) => setLiveOption({ startInLive: e.target.checked })}
                />
              </label>
              <label className="line">
                <span>Buttons when upright</span>
                <select value={live.upright} onChange={(e) => setLiveOption({ upright: e.target.value as LiveOptions['upright'] })}>
                  <option value="sides">At the sides</option>
                  <option value="rows">Top and bottom</option>
                </select>
              </label>
              <label className="line">
                <span>
                  Tap with buttons hidden
                  <small>Hide or show them with a tap in the middle</small>
                </span>
                <select
                  value={live.hiddenTaps}
                  onChange={(e) => setLiveOption({ hiddenTaps: e.target.value as LiveOptions['hiddenTaps'] })}
                >
                  <option value="show">Shows the buttons</option>
                  <option value="fire">Presses the nearest one</option>
                </select>
              </label>
              <label className="line">
                <span>
                  Show song name
                  <small>After a new song or play</small>
                </span>
                <select value={live.songSeconds} onChange={(e) => setLiveOption({ songSeconds: Number(e.target.value) })}>
                  {[0, 5, 10, 20, 30].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? 'Never' : `${n} seconds`}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
      )}

      <h2>About</h2>
      <p className="card pad hint">
        Look-ups send only a position to OpenStreetMap (street) and postcodes.io (postcode and ward), and your postcode to postcodes.io
        (your ward). Nothing is sent to the council or to councillors until you do it yourself.{' '}
        {isNative &&
          `Ward councillors: ${listDate ? `from the council, ${new Date(listDate).toLocaleDateString('en-GB')}` : 'the list built into the app'}.`}{' '}
        Version {APP_VERSION}. Source: <a href="https://github.com/pazz/council-report-app">github.com/pazz/council-report-app</a>
      </p>
    </section>
  )
}
