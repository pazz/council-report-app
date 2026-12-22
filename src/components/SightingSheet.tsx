import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { assignSpot, deleteSightings, setLocation } from '../data/store'
import { toast } from '../lib/toast'
import { whenLabel } from '../lib/when'
import { useObjectUrl } from '../lib/useObjectUrl'
import { Dialog } from './Dialog'
import { MapPicker } from './MapPicker'
import { Icon } from './Icon'
import { Place } from './Place'
import { PlateInput } from './Plate'

const local = (iso: string) => {
  const d = new Date(iso)
  return new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function SightingSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useLiveQuery(() => db.sightings.get(id), [id])
  const url = useObjectUrl(s?.photo ?? null)
  const [mapOpen, setMapOpen] = useState(false)
  const [full, setFull] = useState(false)
  if (!s) return null
  const update = (changes: object) => db.sightings.update(id, changes)
  const remove = async () => {
    const undo = await deleteSightings([id])
    onClose()
    toast('Photo deleted.', undo)
  }
  const leaveSpot = async () => {
    const undo = await assignSpot([id], undefined)
    onClose()
    toast('Taken out of the spot.', undo)
  }
  return (
    <Dialog title={whenLabel(new Date(s.takenAt))} onClose={onClose}>
      <button type="button" className="photo-button" onClick={() => setFull(true)} aria-label="Show the photo full screen">
        <img className="photo" src={url} alt="The photographed vehicle" />
      </button>
      {full && url && <PhotoViewer url={url} onClose={() => setFull(false)} />}
      <label>
        Registration
        <PlateInput reg={s.reg} onChange={(reg) => update({ reg })} />
      </label>
      <label>
        Note
        <input defaultValue={s.note ?? ''} onChange={(e) => update({ note: e.target.value })} />
      </label>
      <label>
        Time
        <input
          type="datetime-local"
          defaultValue={local(s.takenAt)}
          onChange={(e) => e.target.value && update({ takenAt: new Date(e.target.value).toISOString() })}
        />
      </label>
      <Place s={s} />
      <div className="pair">
        <button type="button" onClick={() => setMapOpen(true)}>
          <Icon name="pin" />
          Set location
        </button>
        {s.spotId && (
          <button type="button" onClick={() => void leaveSpot()}>
            Take out of spot
          </button>
        )}
        <button type="button" className="danger" onClick={() => void remove()}>
          <Icon name="trash" />
          Delete
        </button>
      </div>
      {mapOpen && (
        <MapPicker
          at={s.lat !== undefined ? [s.lat, s.lon!] : undefined}
          onClose={() => setMapOpen(false)}
          onPick={(lat, lon) => {
            setMapOpen(false)
            void setLocation([id], lat, lon)
          }}
        />
      )}
    </Dialog>
  )
}

// The photo over the whole screen, in the app itself: opening it as a page of its own left the
// Android app on a blank page. Tap toggles between the whole photo and full size (to read a
// number plate; drag to move around); the close button goes back.
function PhotoViewer({ url, onClose }: { url: string; onClose: () => void }) {
  const [zoomed, setZoomed] = useState(false)
  return (
    <div className="photo-viewer" role="dialog" aria-label="Photo">
      <div className={zoomed ? 'photo-viewer-scroll zoomed' : 'photo-viewer-scroll'} onClick={() => setZoomed(!zoomed)}>
        <img src={url} alt="The photographed vehicle" />
      </div>
      <button type="button" className="photo-viewer-close" onClick={onClose}>
        Close
      </button>
    </div>
  )
}
