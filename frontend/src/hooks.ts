import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

/** Charge une ressource, la recharge toutes les `everyMs` ms (0 = jamais) et quand `deps` change. */
export function usePolling<T>(load: () => Promise<T>, everyMs: number, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let alive = true
    const run = () =>
      loadRef.current()
        .then((d) => {
          if (!alive) return
          setData(d)
          setError(null)
        })
        .catch((e: Error) => alive && setError(e))
        .finally(() => alive && setLoading(false))
    setLoading(true)
    setData(null) // nouvelles dépendances (autre symbole…) : on n'affiche plus les anciennes données
    run()
    const id = everyMs > 0 ? setInterval(run, everyMs) : undefined
    return () => {
      alive = false
      if (id) clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, error, loading }
}

/** Renvoie 'up' / 'down' pendant un instant quand la valeur change (effet « tick »). */
export function useFlash(value: number | undefined): '' | 'flash-up' | 'flash-down' {
  const prev = useRef(value)
  const [flash, setFlash] = useState<'' | 'flash-up' | 'flash-down'>('')
  useEffect(() => {
    if (value === undefined || prev.current === undefined || value === prev.current) {
      prev.current = value
      return
    }
    setFlash(value > prev.current ? 'flash-up' : 'flash-down')
    prev.current = value
    const id = setTimeout(() => setFlash(''), 900)
    return () => clearTimeout(id)
  }, [value])
  return flash
}

export function useClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

/** Page ouverte à la place des panneaux, d'après l'adresse : le bouton « précédent » et l'actualisation marchent. */
export function usePage(): string {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed)
      return () => window.removeEventListener('hashchange', changed)
    },
    () => location.hash.slice(1),
  )
}

/** Retour aux panneaux. Vrai si une page était ouverte. */
export function leavePage(): boolean {
  if (!location.hash) return false
  history.pushState(null, '', location.pathname + location.search)
  window.dispatchEvent(new HashChangeEvent('hashchange')) // pushState ne prévient pas
  return true
}
