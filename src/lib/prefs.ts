// The reporter's name and email, kept only on this device.
export const readPref = (key: 'name' | 'email') => localStorage.getItem(key) ?? ''
export const writePref = (key: 'name' | 'email', value: string) => localStorage.setItem(key, value)
