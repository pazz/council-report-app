import type { ReportKind, Risk, Spot } from '../types'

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
  label: string
  letter: boolean // a letter to the ward councillors fits
}

export const KINDS: Record<ReportKind, KindInfo> = {
  parking: { label: 'Parking in the cycle lane', letter: true },
  speeding: { label: 'Speeding', letter: true },
  driver: { label: 'One driver: dangerous driving or speeding', letter: false },
  damage: { label: 'Damage to the cycle lane', letter: true },
  layout: { label: 'Unsafe layout: bus stop in the lane, too narrow, no line, no crossing', letter: true },
}
export const KIND_ORDER = Object.keys(KINDS) as ReportKind[]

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
