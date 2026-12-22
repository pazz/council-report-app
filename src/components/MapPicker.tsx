import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { currentPosition, LIVERPOOL } from '../lib/geo'
import { Dialog } from './Dialog'

// Tap on the road where the vehicle was; the spots show as circles.
export function MapPicker({
  at,
  onPick,
  onClose,
}: {
  at?: [number, number]
  onPick: (lat: number, lon: number) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const marker = useRef<L.CircleMarker>(null)
  const [picked, setPicked] = useState(at)
  const spots = useLiveQuery(() => db.spots.toArray(), [])

  useEffect(() => {
    const m = L.map(box.current!).setView(at ?? LIVERPOOL, at ? 18 : 13)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(
      m,
    )
    const place = (ll: L.LatLngExpression) => {
      marker.current ??= L.circleMarker(ll, { radius: 9, color: '#a8422c', fillOpacity: 0.8 }).addTo(m)
      marker.current.setLatLng(ll)
    }
    if (at) place(at)
    m.on('click', (e) => {
      place(e.latlng)
      setPicked([e.latlng.lat, e.latlng.lng])
    })
    map.current = m
    if (!at)
      currentPosition().then(
        (p) => m.setView([p.coords.latitude, p.coords.longitude], 18),
        () => {},
      )
    return () => {
      m.remove()
      marker.current = null
    }
    // The map is built once; `at` only sets where it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m || !spots) return
    const layer = L.layerGroup(
      spots.map((s) => L.circle([s.lat, s.lon], { radius: s.radius, color: '#2c5f4f' }).bindTooltip(s.name)),
    ).addTo(m)
    return () => void layer.remove()
  }, [spots])

  return (
    <Dialog title="Where was it parked?" onClose={onClose}>
      <div ref={box} className="map" />
      <p className="hint">Tap the road where the vehicle was parked.</p>
      <button type="button" className="primary wide" disabled={!picked} onClick={() => picked && onPick(...picked)}>
        Use this location
      </button>
    </Dialog>
  )
}
