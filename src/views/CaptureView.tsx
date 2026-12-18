import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { addSighting, setLocation } from '../data/store'
import { currentPosition } from '../lib/geo'
import { shrink } from '../lib/image'
import { photoInfo } from '../lib/time'
import { SightingSheet } from '../components/SightingSheet'
import { Place } from '../components/Place'
import { useObjectUrl } from '../lib/useObjectUrl'

const GUESSED = 'Time guessed from the file date: check it.'

export function CaptureView() {
  const fix = useRef<Promise<GeolocationPosition | undefined>>(Promise.resolve(undefined))
  const [lastId, setLastId] = useState<string>()
  // Ask for location (and warm up the GPS) when the screen opens, not when the camera covers the prompt.
  useEffect(() => {
    fix.current = currentPosition().catch(() => undefined)
  }, [])
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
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
    let id: string
    try {
      id = await addSighting(await shrink(file), new Date())
    } catch (e) {
      setStatus('Could not save the photo: ' + (e as Error).message)
      return
    }
    setLastId(id)
    setStatus('Saved. Waiting for the GPS position…')
    // The first request may have timed out while the camera was open: then ask once more.
    const position = fix.current.then((p) => p ?? currentPosition().catch(() => undefined))
    const pos = await Promise.race([position, new Promise<undefined>((r) => setTimeout(r, 30_000))])
    if (!pos) return setStatus('No GPS position: open the photo and set its location on the map.')
    setStatus('')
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

  return (
    <section>
      <h1>Cycle lane parking</h1>
      <label className="big primary">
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
      <label className="big">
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
      {status && <p role="status">{status}</p>}
      {last && (
        <div className="card">
          <button type="button" className="thumb-img" onClick={() => setOpen(true)} aria-label="Open the last photo">
            <img className="photo preview" src={url} alt="" />
          </button>
          <Place s={last} />
          <label>
            Registration (optional)
            <input
              key={last.id}
              defaultValue={last.reg ?? ''}
              autoCapitalize="characters"
              onChange={(e) => db.sightings.update(last.id, { reg: e.target.value })}
            />
          </label>
          <button type="button" onClick={() => setOpen(true)}>
            Edit, or set location
          </button>
        </div>
      )}
      {counts && (
        <p className="hint">
          <a href="#/sightings">
            {counts.open} unreported sighting{counts.open === 1 ? '' : 's'}, {counts.places} spot{counts.places === 1 ? '' : 's'}
          </a>
        </p>
      )}
      {open && lastId && <SightingSheet id={lastId} onClose={() => setOpen(false)} />}
    </section>
  )
}
