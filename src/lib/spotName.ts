import type { Spot } from '../types'

// A spot is named "Smithdown Road, L15 3JL" when made: the postcode apart, where it still ends the name.
export function spotName({ name, postcode }: Pick<Spot, 'name' | 'postcode'>): { title: string; postcode: string } {
  const end = ', ' + postcode
  return postcode && name.length > end.length && name.endsWith(end)
    ? { title: name.slice(0, -end.length), postcode }
    : { title: name, postcode: '' }
}
