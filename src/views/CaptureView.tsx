import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { addSighting, setLocation } from '../data/store'
import { currentPosition } from '../lib/geo'
import { shrink } from '../lib/image'
import { photoInfo, timeFromName } from '../lib/time'
import { camera, connectHelmet, hasHelmetCamera, useHelmet } from '../lib/helmet'
import type { Dc1File } from '../lib/dc1'
import { SightingSheet } from '../components/SightingSheet'
import { Place } from '../components/Place'
import { useObjectUrl } from '../lib/useObjectUrl'
import { Dc1, importInbox, isNative } from '../lib/native'

// Felt, not read: one pulse when the photo is saved, two when its position is known.
const buzz = (pattern: number | number[]) => navigator.vibrate?.(pattern)

const GUESSED = 'Time guessed from the file date: check it.'
const SHUTTER = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3 7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9Zm3 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
  </svg>
)

export function CaptureView() {
  const fix = useRef<Promise<GeolocationPosition | undefined>>(Promise.resolve(undefined))
  const [lastId, setLastId] = useState<string>()
  // Ask for location (and warm up the GPS) when the screen opens, not when the camera covers the prompt.
  useEffect(() => {
    fix.current = currentPosition().catch(() => undefined)
    void connectHelmet() // the Android app joins the helmet camera at once; does nothing on the web
  }, [])
  const helmet = useHelmet()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
  // Android app: bring in photos taken in the helmet live view whenever the app comes back to the front.
  useEffect(() => {
    if (!isNative) return
    const pull = () =>
      importInbox(async (photo, item) => {
        setLastId(
          await addSighting(
            await shrink(photo),
            new Date(item.takenAt),
            item.lat,
            item.lon,
            undefined,
            // Recorded like the photos fetched from the camera, so that "Fetch new photos" skips it.
            item.source === 'helmet' ? 'dc1:' + item.path.split('/').pop() : undefined,
          ),
        )
      })
        .then((n) => n && setStatus(`Added ${n} photo${n === 1 ? '' : 's'} from the live view.`))
        .catch((e) => setStatus('Could not import from the live view: ' + (e as Error).message))
    void pull()
    const onShow = () => document.visibilityState === 'visible' && void pull()
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])
  const last = useLiveQuery(() => (lastId ? db.sightings.get(lastId) : undefined), [lastId])
  const url = useObjectUrl(last?.photo ?? null)
  const counts = useLiveQuery(async () => {
    const all = await db.sightings.toArray()
    return { open: all.filter((s) => !s.reportedAt.length).length, places: (await db.spots.count()) || 0 }
  })

  // The photo is saved first; the position is added when it comes. Waiting for it before saving
  // hung for good when Chrome's location prompt sat unanswered behind the camera.
  const take = async (file?: File) => {
    if (!file) return
    setStatus('Saving…')
    await save(file, new Date())
  }

  const save = async (photo: Blob, takenAt: Date, source?: string) => {
    const started = performance.now()
    let id: string
    try {
      id = await addSighting(await shrink(photo), takenAt, undefined, undefined, undefined, source)
    } catch (e) {
      setStatus('Could not save the photo: ' + (e as Error).message)
      return
    }
    setLastId(id)
    buzz(80)
    // Shown to tell the app's own work apart from the time spent in the camera app.
    const saved = `Saved in ${((performance.now() - started) / 1000).toFixed(1)} s.`
    setStatus(`${saved} Waiting for the GPS position…`)
    // The first request may have timed out while the camera was open: then ask once more.
    const position = fix.current.then((p) => p ?? currentPosition().catch(() => undefined))
    const pos = await Promise.race([position, new Promise<undefined>((r) => setTimeout(r, 30_000))])
    if (!pos) return setStatus('No GPS position: open the photo and set its location on the map.')
    setStatus(`${saved} Position found.`)
    buzz([60, 80, 60])
    await setLocation([id], pos.coords.latitude, pos.coords.longitude)
  }

  const importFiles = async (files: File[]) => {
    if (!files.length) return
    let n = 0
    for (const file of files) {
      setStatus(`Importing ${++n} of ${files.length}…`)
      try {
        const info = await photoInfo(file)
        setLastId(await addSighting(await shrink(file), info.takenAt, info.lat, info.lon, info.guessed ? GUESSED : undefined))
      } catch (e) {
        setStatus(`Could not import ${file.name}: ${(e as Error).message}`)
        return
      }
    }
    setStatus(`Imported ${files.length}. Photos without a location are under Sightings, “Needs a location”.`)
  }

  // Photos taken with the camera's own or remote button, not yet in the app.
  const fetched = useLiveQuery(async () => new Set((await db.sightings.toArray()).map((s) => s.source).filter(Boolean)))
  const [onCamera, setOnCamera] = useState<Dc1File[]>()
  useEffect(() => {
    if (helmet.status === 'connected' && !busy) camera.photos('A').then(setOnCamera, () => setOnCamera(undefined))
  }, [helmet.status, busy])
  const fresh = (helmet.status === 'connected' && onCamera?.filter((f) => !fetched?.has('dc1:' + f.name))) || []

  const fetchFromCamera = async () => {
    setBusy(true)
    let n = 0
    try {
      for (const f of fresh) {
        setStatus(`Fetching ${++n} of ${fresh.length} from the helmet camera…`)
        setLastId(
          await addSighting(
            await shrink(await camera.download(f)),
            timeFromName(f.name) ?? new Date(),
            undefined,
            undefined,
            undefined,
            'dc1:' + f.name,
          ),
        )
      }
      setStatus(`Fetched ${fresh.length}. They have no location yet: see Sightings, “Needs a location”.`)
    } catch (e) {
      setStatus('Helmet camera: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="capture">
      <h1>Cycle lane parking</h1>
      {status && (
        <p role="status" className="status">
          {status}
        </p>
      )}
      {last && (
        <div className="card last">
          <button type="button" className="last-thumb" onClick={() => setOpen(true)} aria-label="Open the last photo">
            <img src={url} alt="" />
          </button>
          <div>
            <Place s={last} />
            <label>
              Registration
              <input
                key={last.id}
                className="plate"
                defaultValue={last.reg ?? ''}
                autoCapitalize="characters"
                autoComplete="off"
                onChange={(e) => db.sightings.update(last.id, { reg: e.target.value })}
              />
            </label>
          </div>
        </div>
      )}
      <p className="hint capture-links">
        {counts && (
          <a href="#/sightings">
            {counts.open} unreported, {counts.places} spot{counts.places === 1 ? '' : 's'}
          </a>
        )}
        <label className="text-link">
          Import pictures
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              // Copied first: clearing the input below empties its live FileList.
              void importFiles([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
        </label>
      </p>
      {hasHelmetCamera && (
        <p className="hint capture-links helmet">
          <span>
            Helmet camera:{' '}
            {helmet.status === 'connected'
              ? 'connected'
              : helmet.status === 'connecting'
                ? 'connecting…'
                : helmet.status === 'failed'
                  ? helmet.message
                  : 'off'}
          </span>
          {(helmet.status === 'failed' || helmet.status === 'off') && (
            <button type="button" className="text-link" onClick={() => void connectHelmet()}>
              Connect
            </button>
          )}
          {helmet.status === 'connected' && fresh.length > 0 && (
            <button type="button" className="text-link" disabled={busy} onClick={() => void fetchFromCamera()}>
              Fetch {fresh.length} new photo{fresh.length === 1 ? '' : 's'}
            </button>
          )}
        </p>
      )}
      {isNative && (
        <button type="button" className="shutter live" onClick={() => void Dc1.openLive()}>
          Helmet live view
        </button>
      )}
      {/* At the bottom, within thumb reach, and as big as the screen allows: this is used on the road. */}
      <label className="shutter">
        {SHUTTER}
        Take photo
        <input
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onClick={() => (fix.current = currentPosition().catch(() => undefined))}
          onChange={(e) => {
            void take(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {open && lastId && <SightingSheet id={lastId} onClose={() => setOpen(false)} />}
    </section>
  )
}
