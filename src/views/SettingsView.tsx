import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { parseBackup, serialiseBackup } from '../data/backup'
import { download } from '../lib/download'
import { readPref, writePref } from '../lib/prefs'
import { hasHelmetCamera } from '../lib/helmet'
import { Dc1, isNative, type LiveOptions } from '../lib/native'

export function SettingsView() {
  const [name, setName] = useState(readPref('name'))
  const [email, setEmail] = useState(readPref('email'))
  const [status, setStatus] = useState('')
  const [live, setLive] = useState<LiveOptions>()
  useEffect(() => {
    if (isNative) void Dc1.getLiveOptions().then(setLive)
  }, [])
  const setLiveOption = (o: Partial<LiveOptions>) => {
    setLive((old) => old && { ...old, ...o })
    void Dc1.setLiveOptions(o)
  }
  const usage = useLiveQuery(() => navigator.storage?.estimate?.() ?? Promise.resolve(undefined))

  const backup = async () => {
    setStatus('Preparing backup…')
    const blob = await serialiseBackup({ spots: await db.spots.toArray(), sightings: await db.sightings.toArray() })
    try {
      await download(`council-report-backup-${new Date().toLocaleDateString('en-CA')}.jsonl`, blob, blob.type)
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
      await db.transaction('rw', db.spots, db.sightings, async () => {
        await db.spots.clear()
        await db.sightings.clear()
        await db.spots.bulkAdd(data.spots)
        await db.sightings.bulkAdd(data.sightings)
      })
      setStatus('Restored.')
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  return (
    <section>
      <h1>Settings</h1>
      <p className="hint">Used only to fill in the council form and to sign letters. They stay on this phone.</p>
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

      {live && (
        <>
          <h2>Live view</h2>
          <label className="check">
            <input type="checkbox" checked={live.startInLive} onChange={(e) => setLiveOption({ startInLive: e.target.checked })} />
            Open the live view when the app starts
          </label>
          <p className="hint">Layout</p>
          {(
            [
              ['edges', 'Picture on the whole screen, buttons at its edges, upright or sideways (a tap anywhere presses the nearest)'],
              ['beside', 'Buttons in a column beside the picture (below it when upright)'],
              ['pages', 'Buttons beside the picture, music on a second page (swipe the buttons)'],
            ] as const
          ).map(([value, text]) => (
            <label className="check" key={value}>
              <input type="radio" name="layout" checked={live.layout === value} onChange={() => setLiveOption({ layout: value })} />
              {text}
            </label>
          ))}
          {live.layout === 'edges' && (
            <label>
              Buttons when upright
              <select value={live.upright} onChange={(e) => setLiveOption({ upright: e.target.value as LiveOptions['upright'] })}>
                <option value="sides">At the sides, full height (as sideways)</option>
                <option value="rows">In a row at the top and at the bottom</option>
              </select>
            </label>
          )}
          {live.layout === 'edges' && (
            <label>
              Song name after a new song or play
              <select value={live.songSeconds} onChange={(e) => setLiveOption({ songSeconds: Number(e.target.value) })}>
                {[0, 5, 10, 20, 30].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Not shown' : `${n} seconds`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}

      <h2>Backup</h2>
      <p className="hint">
        {isNative
          ? 'Photos are kept in this app only. Uninstalling it deletes them.'
          : 'Photos live only in this browser. Clearing site data, or uninstalling the browser, deletes them.'}
        {usage?.usage !== undefined && ` In use: ${Math.round(usage.usage / 1e6)} MB.`}
      </p>
      <div className="row">
        <button type="button" onClick={() => void backup()}>
          Download backup
        </button>
        <label className="button">
          Restore backup
          <input
            type="file"
            accept=".jsonl,.json,application/json,application/x-ndjson"
            hidden
            onChange={(e) => void restore(e.target.files?.[0])}
          />
        </label>
      </div>
      {status && <p role="status">{status}</p>}

      <h2>About</h2>
      <p className="hint">
        Look-ups send only a position to OpenStreetMap (street) and postcodes.io (postcode and ward). Nothing is sent to the council or to
        councillors until you do it yourself. Source:{' '}
        <a href="https://github.com/pazz/council-report-app">github.com/pazz/council-report-app</a>
      </p>
    </section>
  )
}
