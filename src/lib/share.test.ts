import { afterEach, expect, test, vi } from 'vitest'

const saved: string[] = []
vi.mock('./download', () => ({ download: (name: string) => saved.push(name) }))
const { shareFiles } = await import('./share')

const files = (n: number) => Array.from({ length: n }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' }))
const share = vi.fn().mockResolvedValue(undefined)

afterEach(() => {
  saved.length = 0
  share.mockReset().mockResolvedValue(undefined)
  vi.unstubAllGlobals()
})

test('up to ten photos go to the share sheet with the letter', async () => {
  vi.stubGlobal('navigator', { canShare: () => true, share })
  expect(await shareFiles(files(10), { text: 'letter' })).toBe('shared')
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ text: 'letter' }))
  expect(saved).toEqual([])
})

test('more than ten photos are saved, and the letter is shared on its own', async () => {
  vi.stubGlobal('navigator', { canShare: () => true, share })
  expect(await shareFiles(files(11), { text: 'letter' })).toBe('saved')
  expect(saved).toHaveLength(11)
  expect(share).toHaveBeenCalledWith({ text: 'letter' })
})

test('a refused share falls back to saving; a cancelled one does nothing', async () => {
  vi.stubGlobal('navigator', {
    canShare: () => true,
    share: share.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotAllowedError' })),
  })
  expect(await shareFiles(files(2))).toBe('saved')
  expect(saved).toHaveLength(2)
  saved.length = 0
  share.mockRejectedValueOnce(Object.assign(new Error(), { name: 'AbortError' }))
  expect(await shareFiles(files(2))).toBe('cancelled')
  expect(saved).toEqual([])
})
