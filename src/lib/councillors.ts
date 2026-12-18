import wards from '../data/councillors.json'

export interface Councillor {
  name: string
  party: string
  email: string
}

// postcodes.io and the council spell some ward names differently ("and" or "&", apostrophes).
const key = (ward: string) =>
  ward
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z]/g, '')
const byKey = new Map(Object.entries(wards as Record<string, Councillor[]>).map(([w, c]) => [key(w), c]))

export const councillorsFor = (ward: string): Councillor[] => byKey.get(key(ward)) ?? []
