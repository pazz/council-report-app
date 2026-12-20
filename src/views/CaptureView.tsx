import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { addSighting, setLocation } from '../data/store'
import { currentPosition } from '../lib/geo'
import { shrink } from '../lib/image'
import { timeFromName } from '../lib/time'
import { camera, connectHelmet, hasHelmetCamera, useHelmet } from '../lib/helmet'
import type { Dc1File } from '../lib/dc1'
import { SightingSheet } from '../components/SightingSheet'
import { Place } from '../components/Place'
import { useObjectUrl } from '../lib/useObjectUrl'
import type { Sighting } from '../types'
import { Icon } from '../components/Icon'
import { Dc1, importInbox, isNative } from '../lib/native'

// Felt, not read: one pulse when the photo is saved, two when its position is known.
const buzz = (pattern: number | number[]) => navigator.vibrate?.(pattern)

// The photos of the last ride: unreported, taken in the last 24 hours.
const RIDE_MS = 24 * 3600_000

export function CaptureView() {
  const fix = useRef<Promise<GeolocationPosition | undefined>>(Promise.resolve(undefined))
  const [open, setOpen] = useState<string>()
  // Ask for location (and warm up the GPS) when the screen opens, not when the camera covers the prompt.
  useEffect(() => {
    fix.current = currentPosition().catch(() => undefined)
    void connectHelmet() // the Android app joins the helmet camera at once; does nothing on the web
  }, [])
  const helmet = useHelmet()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  // Android app: bring in photos taken in the helmet live view whenever the app comes back to the front.
  useEffect(() => {
    if (!isNative) return
    const pull = () =>
      importInbox(async (photo, item) => {
        await addSighting(
          await shrink(photo),
          new Date(item.takenAt),
          item.lat,
          item.lon,
          undefined,
          // Recorded like the photos fetched from the camera, so that they aren't fetched again.
          item.source === 'helmet' ? 'dc1:' + item.path.split('/').pop() : undefined,
        )
      })
        .then((n) => n && setStatus(`Added ${n} photo${n === 1 ? '' : 's'} from the live view.`))
        .catch((e) => setStatus('Could not import from the live view: ' + (e as Error).message))
    void pull()
    const onShow = () => document.visibilityState === 'visible' && void pull()
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])
  const ride = useLiveQuery(async () => {
    const since = new Date(Date.now() - RIDE_MS).toISOString()
    return (await db.sightings.where('takenAt').above(since).reverse().sortBy('takenAt')).filter((s) => !s.reportedAt.length)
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

  // Photos taken with the camera's own or remote button, not yet in the app.
  const fetched = useLiveQuery(async () => new Set((await db.sightings.toArray()).map((s) => s.source).filter(Boolean)))
  const [onCamera, setOnCamera] = useState<Dc1File[]>()
  useEffect(() => {
    if (helmet.status === 'connected' && !busy) camera.photos('A').then(setOnCamera, () => setOnCamera(undefined))
  }, [helmet.status, busy])
  const fresh = (helmet.status === 'connected' && onCamera?.filter((f) => !fetched?.has('dc1:' + f.name))) || []

  // Recent ones come in by themselves (below); older ones (the card keeps them for long) on request.
  const [opened] = useState(() => Date.now()) // when this screen opened
  const isRecent = (f: Dc1File) => (timeFromName(f.name)?.getTime() ?? 0) > opened - RIDE_MS
  const recent = fresh.filter(isRecent)
  const older = fresh.filter((f) => !isRecent(f))

  const fetchFromCamera = async (list: Dc1File[]) => {
    setBusy(true)
    let n = 0
    try {
      for (const f of list) {
        setStatus(`Fetching ${++n} of ${list.length} from the helmet camera…`)
        await addSighting(
          await shrink(await camera.download(f)),
          timeFromName(f.name) ?? new Date(),
          undefined,
          undefined,
          undefined,
          'dc1:' + f.name,
        )
      }
      setStatus(`Fetched ${list.length} from the helmet camera. They have no location yet: see Sightings, “Needs a location”.`)
    } catch (e) {
      setStatus('Helmet camera: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Photos taken with the camera's remote while the live view was closed come in by themselves, once
  // per photo (a failed one is not tried again until the app restarts).
  const tried = useRef(new Set<string>())
  useEffect(() => {
    const todo = recent.filter((f) => !tried.current.has(f.name))
    if (busy || !todo.length) return
    todo.forEach((f) => tried.current.add(f.name))
    void fetchFromCamera(todo)
  })

  return (
    <section className="capture">
      <h1>Capture</h1>
      {status && (
        <p role="status" className="status">
          {status}
        </p>
      )}
      {/* The camera's state shows only while photos come in: the app connects by itself. */}
      {hasHelmetCamera && busy && <p className="hint">Helmet camera: fetching photos…</p>}
      {older.length > 0 && !busy && (
        <p className="hint">
          <button type="button" className="text-link" onClick={() => void fetchFromCamera(older)}>
            Fetch {older.length} older photo{older.length === 1 ? '' : 's'} from the helmet camera
          </button>
        </p>
      )}
      {isNative ? (
        <button type="button" className="shutter live" onClick={() => void Dc1.openLive()}>
          <Icon name="video" className="" />
          Live view
        </button>
      ) : (
        <label className="shutter">
          <Icon name="camera" className="" />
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
      )}

      <h2>New photos{ride?.length ? ` (${ride.length})` : ''}</h2>
      {ride && ride.length === 0 && (
        <p className="hint">Photos from the last 24 hours come here: add the registration, then sort them into spots under Sightings.</p>
      )}
      {ride?.map((s) => (
        <NewPhoto key={s.id} s={s} onOpen={() => setOpen(s.id)} />
      ))}
      {!!ride?.length && (
        <p className="hint">
          <a href="#/sightings">Sort them into spots</a>
        </p>
      )}
      {open && <SightingSheet id={open} onClose={() => setOpen(undefined)} />}
    </section>
  )
}

// One photo of the ride: where it is (and its spot), and its registration.
function NewPhoto({ s, onOpen }: { s: Sighting; onOpen: () => void }) {
  const url = useObjectUrl(s.photo)
  return (
    <div className="card last">
      <button
        type="button"
        className="last-thumb"
        onClick={onOpen}
        aria-label={'Open photo of ' + new Date(s.takenAt).toLocaleTimeString('en-GB')}
      >
        <img src={url} alt="" />
      </button>
      <div>
        <Place s={s} />
        <label>
          Registration
          <input
            className="plate"
            defaultValue={s.reg ?? ''}
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => db.sightings.update(s.id, { reg: e.target.value })}
          />
        </label>
      </div>
    </div>
  )
}
