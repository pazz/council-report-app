import type { ReportKind, Risk, Route, Spot } from '../types'

// Where each kind of report goes. Liverpool's own pages (checked 20 December 2026):
// - parking: the "report problem parking" form, which the app fills in;
// - potholes and surface damage: a map-based form (cycle paths are repaired from 2.5 cm deep);
// - worn road markings, and new ones (such as yellow lines where people park across a route): the
//   road markings form;
// - faults such as traffic lights out: by phone only, 0151 233 3001 (also for emergencies on the road);
// - a driver: Merseyside Police's road traffic report (not checked: the site blocks scripts).
export const PARKING_FORM = 'https://liverpool.gov.uk/contact-us/streets-and-roads/report-problem-parking/'
export const POTHOLE_MAP = 'https://liverpool.gov.uk/parking-roads-and-travel/report-an-issue/roads-and-pavements/potholes-map/'
export const MARKINGS_FORM =
  'https://liverpool.gov.uk/parking-roads-and-travel/report-an-issue/roads-and-pavements/report-road-marking-form/'
export const POLICE_REPORT = 'https://www.merseyside.police.uk/ro/report/'
export const HIGHWAYS_PHONE = '0151 233 3001'

export interface KindInfo {
  letter: boolean // a letter to the ward councillors fits
}

export const KINDS: Record<ReportKind, KindInfo> = {
  parking: { letter: true },
  speeding: { letter: true },
  driver: { letter: false },
  damage: { letter: true },
  layout: { letter: true },
}
export const KIND_ORDER = Object.keys(KINDS) as ReportKind[]

// The kinds in lists: a few words, and what they cover underneath.
export const KIND_SHORT: Record<ReportKind, { label: string; covers?: string }> = {
  parking: { label: 'Parking in the cycle lane' },
  speeding: { label: 'Speeding' },
  driver: { label: 'One driver', covers: 'Dangerous driving or speeding, goes to the police' },
  damage: { label: 'Damage to the cycle lane', covers: 'Potholes, broken surface, worn paint' },
  layout: { label: 'Unsafe layout', covers: 'Bus stop in the lane, too narrow, no line, no crossing' },
}

// Where a report went, in the list of reports.
export const ROUTES: Record<Route, string> = {
  'council-form': 'council form',
  police: 'police',
  pothole: "council's pothole map",
  markings: 'road markings form',
  letter: 'letter to the councillors',
  other: 'marked as reported',
}

// Who is put at risk, as the reports say it.
export const RISKS: Record<Risk, string> = {
  cycling: 'people cycling',
  walking: 'people walking',
  wheels: 'wheelchair and pushchair users',
  children: 'children on their way to school',
  bus: 'bus passengers',
  driving: 'other drivers',
}
export const RISK_ORDER = Object.keys(RISKS) as Risk[]

// Spots typed in the first design (20 December) suggest their old type.
const OLD: Record<string, ReportKind> = {
  'lane-parking': 'parking',
  'one-parking': 'parking',
  speeding: 'speeding',
  'one-driving': 'driver',
  damage: 'damage',
  layout: 'layout',
}
export const suggestedKind = (spot: Spot): ReportKind => spot.lastKind ?? OLD[spot.kind ?? ''] ?? 'parking'
export const suggestedRisks = (spot: Spot): Risk[] => spot.risks ?? ['cycling']
