import { useEffect, useState } from 'react'
import { CaptureView } from './views/CaptureView'
import { SightingsView } from './views/SightingsView'
import { SpotView } from './views/SpotView'
import { SettingsView } from './views/SettingsView'

// Hash routes, so the phone's back button works and GitHub Pages needs no rewrites.
function useHash() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash.replace(/^#\/?/, '')
}

const TABS = [
  ['', 'Capture'],
  ['sightings', 'Sightings'],
  ['settings', 'Settings'],
] as const

export default function App() {
  const route = useHash()
  const [page, arg] = route.split('/')
  return (
    <div className="app">
      <main>
        {page === 'sightings' ? (
          <SightingsView />
        ) : page === 'spot' && arg ? (
          <SpotView key={arg} id={arg} />
        ) : page === 'settings' ? (
          <SettingsView />
        ) : (
          <CaptureView />
        )}
      </main>
      <nav className="tabs">
        {TABS.map(([path, label]) => (
          <a key={path} href={'#/' + path} aria-current={page === path || (path === 'sightings' && page === 'spot') ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
    </div>
  )
}
