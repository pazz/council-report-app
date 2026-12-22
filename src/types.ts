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

// What a report is about; it decides the wording and where it goes (src/lib/kinds.ts).
export type ReportKind = 'parking' | 'speeding' | 'driver' | 'damage' | 'layout'
// Who is put at risk, ticked on the report screen.
export type Risk = 'cycling' | 'walking' | 'wheels' | 'children' | 'bus' | 'driving'
// Where a report went.
export type Route = 'council-form' | 'police' | 'pothole' | 'markings' | 'letter' | 'other'

// One report of some photos of a spot, kept so later reports can cite it.
export interface Report {
  id: string
  spotId: string
  kind: ReportKind
  route: Route
  also?: Route[] // where else the same report went, for example the letter after the council form
  sightingIds: string[]
  at: string // ISO date-time
}

// A place where photos are collected. It says nothing about what is reported: each report does.
export interface Spot extends Place {
  lastKind?: ReportKind // the last report's kind, offered first next time
  risks?: Risk[] // who was put at risk in the last report, ticked again next time
  kind?: string // spots made between 20 December's first and second design: a hint for lastKind
  id: string
  name: string
  lat: number
  lon: number
  radius: number // metres
  recipients: string // councillor emails, comma separated
  createdAt: string
}
