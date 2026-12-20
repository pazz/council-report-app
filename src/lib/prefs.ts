// The reporter's details, kept only on this device. homeWard is looked up from the postcode.
// backupAt: when the last backup was saved (ISO time).
type Key = 'name' | 'email' | 'postcode' | 'homeWard' | 'backupAt'
export const readPref = (key: Key) => localStorage.getItem(key) ?? ''
export const writePref = (key: Key, value: string) => localStorage.setItem(key, value)
