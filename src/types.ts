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

export interface Spot extends Place {
  id: string
  name: string
  lat: number
  lon: number
  radius: number // metres
  recipients: string // councillor emails, comma separated
  createdAt: string
}
