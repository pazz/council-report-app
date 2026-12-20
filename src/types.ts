export interface Place {
  street: string
  postcode: string
  ward: string
  council: string
}

export interface Sighting extends Partial<Place> {
  id: string
  photo: Blob
  takenAt: string // ISO date-time
  lat?: number
  lon?: number
  spotId?: string
  reg?: string
  note?: string
  source?: string // where it came from, e.g. dc1:20261219110552_005617A.JPG (helmet camera)
  reportedAt: string[] // ISO dates of the reports that included it
  createdAt: string
}

// What a spot is about; it decides the wording and where the report goes (src/lib/kinds.ts).
export type SpotKind = 'lane-parking' | 'speeding' | 'one-parking' | 'one-driving' | 'damage' | 'danger'

export interface Spot extends Place {
  kind?: SpotKind // missing on spots made before types: cycle lane parking
  id: string
  name: string
  lat: number
  lon: number
  radius: number // metres
  recipients: string // councillor emails, comma separated
  createdAt: string
}
