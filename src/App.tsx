import { useEffect, useLayoutEffect, useState } from 'react'
import { CaptureView } from './views/CaptureView'
import { SightingsView } from './views/SightingsView'
import { SpotView } from './views/SpotView'
import { SettingsView } from './views/SettingsView'
import { Icon } from './components/Icon'
import { Toast } from './components/Toast'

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
  ['', 'Capture', 'camera'],
  ['sightings', 'Sightings', 'images'],
  ['settings', 'Settings', 'sliders'],
] as const

export default function App() {
  const route = useHash()
  // #/spot/<id> is a spot's page; #/spot/<id>/report/<1 to 3> the steps of reporting it.
  const [page, arg, sub, step] = route.split('/')
  const reporting = page === 'spot' && sub === 'report'
  // In braces: newer browsers return a promise from scrollTo, which React would take for a clean-up.
  useLayoutEffect(() => {
    scrollTo(0, 0)
  }, [route])
  return (
    <div className="app">
      <main>
        {page === 'sightings' ? (
          <SightingsView />
        ) : page === 'spot' && arg ? (
          <SpotView key={arg} id={arg} step={reporting ? Number(step) || 1 : undefined} />
        ) : page === 'settings' ? (
          <SettingsView />
        ) : (
          <CaptureView />
        )}
      </main>
      {!reporting && (
        <nav className="tabs">
          {TABS.map(([path, label, icon]) => (
            <a key={path} href={'#/' + path} aria-current={page === path || (path === 'sightings' && page === 'spot') ? 'page' : undefined}>
              <span>
                <Icon name={icon} />
              </span>
              {label}
            </a>
          ))}
        </nav>
      )}
      <Toast />
    </div>
  )
}
