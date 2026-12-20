import type { Spot, SpotKind } from '../types'

// Where each kind of report goes. Liverpool's own pages (checked 20 December 2026):
// - parking: the "report problem parking" form, which the app fills in;
// - potholes and surface damage: a map-based form (cycle paths are repaired from 2.5 cm deep);
// - worn road markings: their own form;
// - new road markings (such as yellow lines where people park across a route): the road markings form;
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
  oneOff: boolean // one occasion: later photos nearby do not join it
  letter: boolean // a letter to the ward councillors fits
}

export const KINDS: Record<SpotKind, KindInfo> = {
  'lane-parking': { label: 'Cycle lane parking (keeps happening)', oneOff: false, letter: true },
  speeding: { label: 'Speeding (keeps happening)', oneOff: false, letter: true },
  'one-parking': { label: 'One parked vehicle', oneOff: true, letter: false },
  'one-driving': { label: 'One driver: speeding or dangerous driving', oneOff: true, letter: false },
  damage: { label: 'Damage to the cycle lane', oneOff: false, letter: true },
  layout: { label: 'Unsafe layout: bus stop in the lane, too narrow, no line, no crossing', oneOff: false, letter: true },
}

export const kindOf = (spot: Pick<Spot, 'kind'>): SpotKind => spot.kind ?? 'lane-parking'
export const isOneOff = (spot: Pick<Spot, 'kind'>) => KINDS[kindOf(spot)].oneOff
