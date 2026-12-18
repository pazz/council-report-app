// Writes src/data/councillors.json (ward -> councillors with their council email) from
// Liverpool's ModernGov web service. It sends no CORS header, so the browser cannot ask it
// directly; CI runs this before each build and the committed copy is the fallback.
import { writeFileSync } from 'node:fs'

const URL = 'https://councillors.liverpool.gov.uk/mgWebService.asmx/GetCouncillorsByWard'
const xml = await (await fetch(URL, { signal: AbortSignal.timeout(30_000) })).text()
const tag = (s, name) => (s.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1]?.trim() || ''
const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")

const wards = {}
for (const ward of xml.split('<ward>').slice(1)) {
  const name = decode(tag(ward, 'wardtitle'))
  wards[name] = ward
    .split('<councillor>')
    .slice(1)
    .map((c) => ({ name: decode(tag(c, 'fullusername')), party: decode(tag(c, 'politicalpartytitle')), email: tag(c, 'email') }))
    .filter((c) => c.email)
}
if (Object.keys(wards).length < 50) throw new Error(`Only ${Object.keys(wards).length} wards found; not overwriting.`)
writeFileSync(new globalThis.URL('../src/data/councillors.json', import.meta.url), JSON.stringify(wards, null, 1) + '\n')
console.log(`${Object.keys(wards).length} wards`)
