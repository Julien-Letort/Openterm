import { useSyncExternalStore } from 'react'

/**
 * Téléphone : fenêtre étroite, ou écran tactile très bas (téléphone tourné à l'horizontale).
 * Une tablette garde la grille de l'ordinateur.
 */
export const PHONE = '(max-width: 700px), (max-height: 500px) and (pointer: coarse)'
export const NARROW = '(max-width: 700px)'
export const TOUCH = '(pointer: coarse)'
export const MOBILE = `${TOUCH}, ${NARROW}`

/** Vrai tant que la fenêtre correspond à la requête CSS. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', changed)
      return () => list.removeEventListener('change', changed)
    },
    () => window.matchMedia(query).matches,
  )
}
