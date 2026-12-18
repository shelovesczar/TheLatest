import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { reportClientError } from './services/errorReportingService'

window.addEventListener('error', (event) => {
  reportClientError({
    message: event.message || 'Unhandled window error',
    stack: event.error?.stack || '',
  })
})

window.addEventListener('unhandledrejection', (event) => {
  reportClientError({
    message: event.reason?.message || String(event.reason || 'Unhandled promise rejection'),
    stack: event.reason?.stack || '',
  })
})

// After a deploy, a tab opened earlier still asks for the old build's page
// files (e.g. CategoryPage-<old hash>.js), which no longer exist. Reload once
// to pick up the new build instead of leaving the page broken. The flag stops
// a reload loop if the file is missing for some other reason.
const CHUNK_RELOAD_KEY = 'thelatest:chunk-reload-at'
window.addEventListener('vite:preloadError', (event) => {
  let lastReload = 0
  try {
    lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0
  } catch {
    // sessionStorage can be unavailable (private mode); reload anyway.
  }
  if (Date.now() - lastReload < 60_000) return
  event.preventDefault()
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    // ignore
  }
  window.location.reload()
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
