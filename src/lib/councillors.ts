import builtIn from '../data/councillors.json'

export interface Councillor {
  name: string
  party: string
  email: string
}
type Wards = Record<string, Councillor[]>

// postcodes.io and the council spell some ward names differently ("and" or "&", apostrophes).
const key = (ward: string) =>
  ward
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z]/g, '')
const index = (wards: Wards) => new Map(Object.entries(wards).map(([w, c]) => [key(w), c]))

// The list built into the app (scripts/fetch-councillors.mjs), until the app has fetched a newer one.
const STORE = 'councillors'
let byKey = index(builtIn as Wards)
try {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: string; wards: Wards } | null
  if (saved) byKey = index(saved.wards)
} catch {
  // keep the built-in list
}

export const councillorsFor = (ward: string): Councillor[] => byKey.get(key(ward)) ?? []
export const sameWard = (a: string, b: string) => !!a && !!b && key(a) === key(b)

// The council's ModernGov answer (GetCouncillorsByWard) as ward -> councillors, as the build script reads it.
export function parseCouncillors(xml: string): Wards {
  const tag = (s: string, name: string) => (s.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1]?.trim() || ''
  const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'")
  const wards: Wards = {}
  for (const ward of xml.split('<ward>').slice(1)) {
    wards[decode(tag(ward, 'wardtitle'))] = ward
      .split('<councillor>')
      .slice(1)
      .map((c) => ({ name: decode(tag(c, 'fullusername')), party: decode(tag(c, 'politicalpartytitle')), email: tag(c, 'email') }))
      .filter((c) => c.email)
  }
  return wards
}

// In the app, fetches the list again once a week (the council's server allows no browser to ask).
// Councillors change at elections and by-elections; a failed fetch keeps the list there is.
export async function refreshCouncillors(fetchXml: () => Promise<string>, maxAgeDays = 7): Promise<boolean> {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: string } | null
  if (saved && Date.now() - Date.parse(saved.at) < maxAgeDays * 86_400_000) return false
  const wards = parseCouncillors(await fetchXml())
  if (Object.keys(wards).length < 50) throw new Error(`Only ${Object.keys(wards).length} wards in the council's list`)
  localStorage.setItem(STORE, JSON.stringify({ at: new Date().toISOString(), wards }))
  byKey = index(wards)
  return true
}

export const councillorsUpdated = (): string => (JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: string } | null)?.at ?? ''
