import { expect, test } from 'vitest'
import { councillorsFor, parseCouncillors, refreshCouncillors } from './councillors'

test('ward names match however postcodes.io spells them', () => {
  expect(councillorsFor('Kensington and Fairfield').length).toBeGreaterThan(0)
  expect(councillorsFor('Kensington & Fairfield')).toEqual(councillorsFor('kensington and fairfield'))
  expect(councillorsFor('Nowhere')).toEqual([])
})

test("the council's answer is read like the build script reads it", () => {
  const xml = `<councillorsbyward><wards><ward><wardtitle>Smith &amp; Jones</wardtitle><councillors>
    <councillor><fullusername>Councillor Ann O&apos;Hara</fullusername><politicalpartytitle>Green Party</politicalpartytitle><email>ann@x.uk</email></councillor>
    <councillor><fullusername>Vacant</fullusername><politicalpartytitle></politicalpartytitle><email></email></councillor>
  </councillors></ward></wards></councillorsbyward>`
  expect(parseCouncillors(xml)).toEqual({ 'Smith & Jones': [{ name: "Councillor Ann O'Hara", party: 'Green Party', email: 'ann@x.uk' }] })
})

test('a fetched list replaces the built-in one, at most once a week', async () => {
  const name = (i: number) => 'Ward ' + String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26))
  const ward = (i: number) =>
    `<ward><wardtitle>${name(i)}</wardtitle><councillor><fullusername>C ${i}</fullusername><email>c${i}@x.uk</email></councillor></ward>`
  const xml = Array.from({ length: 60 }, (_, i) => ward(i)).join('')
  const store = new Map<string, string>() // tests run without a browser
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage
  localStorage.removeItem('councillors')
  expect(await refreshCouncillors(async () => xml)).toBe(true)
  expect(councillorsFor(name(7))[0].email).toBe('c7@x.uk')
  expect(await refreshCouncillors(async () => '')).toBe(false) // fresh enough: not fetched again
  localStorage.removeItem('councillors')
  await expect(refreshCouncillors(async () => ward(1))).rejects.toThrow(/Only 1 wards/)
})
