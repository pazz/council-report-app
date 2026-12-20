// The reporter's details, kept only on this device. homeWard is looked up from the postcode.
type Key = 'name' | 'email' | 'postcode' | 'homeWard'
export const readPref = (key: Key) => localStorage.getItem(key) ?? ''
export const writePref = (key: Key, value: string) => localStorage.setItem(key, value)
