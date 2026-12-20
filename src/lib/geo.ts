import type { Place, Spot } from '../types'
import { isOneOff } from './kinds'

export const LIVERPOOL: [number, number] = [53.4084, -2.9916]

// Metres between two points (equirectangular; exact enough over a few kilometres).
export function distance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad)
  const y = (lat2 - lat1) * rad
  return Math.hypot(x, y) * 6_371_000
}

// The closest spot whose radius covers the point, if any. One-off reports (one vehicle, one driver)
// take no later photos.
export function nearestSpot(lat: number, lon: number, spots: Spot[]): Spot | undefined {
  let best: Spot | undefined
  let bestD = Infinity
  for (const s of spots) {
    if (isOneOff(s)) continue
    const d = distance(lat, lon, s.lat, s.lon)
    if (d <= s.radius && d < bestD) [best, bestD] = [s, d]
  }
  return best
}

async function getJson(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res.json()
}

// Nominatim allows about one request a second, so look-ups queue behind each other.
let queue: Promise<unknown> = Promise.resolve()

// Street, postcode, ward and council at a point, from OpenStreetMap and postcodes.io (ONS data).
export function locate(lat: number, lon: number): Promise<Place> {
  const run = async (): Promise<Place> => {
    const q = new URLSearchParams({ lat: String(lat), lon: String(lon), format: 'jsonv2', zoom: '17', addressdetails: '1' })
    const [place, near] = await Promise.all([
      getJson('https://nominatim.openstreetmap.org/reverse?' + q),
      getJson(`https://api.postcodes.io/postcodes?lon=${lon}&lat=${lat}&limit=1&radius=500`),
    ])
    const pc = near.result?.[0]
    return {
      street: place.address?.road ?? '',
      postcode: pc?.postcode ?? '',
      ward: pc?.admin_ward ?? '',
      council: pc?.admin_district ?? '',
    }
  }
  const result = queue.then(run, run)
  queue = result.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)))
  return result
}

export function currentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 }),
  )
}

// The ward of a full postcode (postcodes.io), or '' if the postcode is unknown.
export async function wardOf(postcode: string): Promise<string> {
  const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode.trim())}`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (res.status === 404) return ''
  if (!res.ok) throw new Error(`api.postcodes.io answered ${res.status}`)
  return (await res.json()).result?.admin_ward ?? ''
}

// "l170ba" or "L17  0BA" as "L17 0BA": a UK postcode ends in a digit and two letters after the space.
export const tidyPostcode = (pc: string) => {
  const t = pc.replace(/\s+/g, '').toUpperCase()
  return /^[A-Z0-9]{2,4}\d[A-Z]{2}$/.test(t) ? `${t.slice(0, -3)} ${t.slice(-3)}` : pc.trim().toUpperCase()
}
