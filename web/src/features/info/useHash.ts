/** The part of the address after #, which is how the policy pages are reached. */
import { useSyncExternalStore } from 'react'

function subscribe(changed: () => void) {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}

export const useHash = () => useSyncExternalStore(subscribe, () => window.location.hash)

export function clearHash() {
  if (!window.location.hash) return
  window.history.pushState(null, '', window.location.pathname + window.location.search)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}
