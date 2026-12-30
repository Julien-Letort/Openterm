import { useEffect, useRef } from 'react'
import { api, type Account, type Preferences } from './api'
import { savedDateFormat, setDateFormat, type DateFormat } from './dates'
import { isLang, savedLang, setLang, type Lang } from './i18n'

let last: Promise<unknown> = Promise.resolve()

/** Enregistre avec le compte, l'un après l'autre : le dernier choix doit être le dernier enregistré. */
function save(changes: Partial<Preferences>): Promise<unknown> {
  last = last.catch(() => {}).then(() => api.savePreferences(changes))
  return last
}

/** Change la langue tout de suite, puis l'enregistre avec le compte. L'erreur dit qu'elle reste sur cet appareil. */
export function chooseLang(lang: Lang): Promise<unknown> {
  setLang(lang)
  return save({ lang })
}

/** De même pour le format des dates. */
export function chooseDateFormat(dates: DateFormat): Promise<unknown> {
  setDateFormat(dates)
  return save({ dates })
}

/** À l'ouverture : le compte décide. S'il n'a encore rien, il reçoit le choix déjà fait sur cet appareil. */
export function applyPreferences({ preferences }: Account) {
  if (!preferences) return // base de données injoignable : on garde les choix de cet appareil
  const here = savedLang()
  if (preferences.lang) setLang(preferences.lang)
  else if (isLang(here)) chooseLang(here).catch(() => {}) // nouvel essai à la prochaine ouverture
  const dates = savedDateFormat()
  if (preferences.dates) setDateFormat(preferences.dates)
  else if (dates) chooseDateFormat(dates).catch(() => {})
}

/**
 * Liste à montrer à l'ouverture.
 * `inAccount` : un compte a déjà ce qui est sur cet appareil. On peut donc le remplacer sans rien perdre. Sinon, on
 * ajoute au compte ce que l'appareil a en plus.
 */
export function openingValue<T>(
  account: T | null, device: T, inAccount: boolean, initial: T, merge: (account: T, device: T) => T,
): T {
  if (account === null) return inAccount ? initial : device // initial : l'appareil a servi à un autre compte
  return inAccount ? account : merge(account, device)
}

/** Les titres du compte, puis ceux ajoutés sur l'appareil. Les titres proposés au départ ne sont pas un choix. */
export function mergeWatchlists(account: string[], device: string[], initial: string[]): string[] {
  return [...account, ...device.filter((s) => !account.includes(s) && !initial.includes(s))]
}

const marker = (key: string) => `openterm.synced.${key}`

function isInAccount(key: string): boolean {
  try {
    return localStorage.getItem(marker(key)) !== null
  } catch {
    return false
  }
}

function setInAccount(key: string, yes: boolean) {
  try {
    if (yes) localStorage.setItem(marker(key), '1')
    else localStorage.removeItem(marker(key))
  } catch {
    /* navigation privée */
  }
}

interface Synced<T> {
  key: 'watchlist' | 'layouts'
  /** Ce que montre l'appareil. */
  value: T
  /** Avant tout choix. */
  initial: T
  /** undefined : pas de compte, ou base de données injoignable. */
  account: T | null | undefined
  merge: (account: T, device: T) => T
  onOpen: (value: T) => void
  onError: (error: Error) => void
}

/** Garde une liste avec le compte : la reprend à l'ouverture, puis enregistre chaque changement. */
export function useSynced<T>(options: Synced<T>) {
  const { key, account } = options
  const now = JSON.stringify(options.value)
  const current = useRef(options)
  const first = useRef(now)
  const sent = useRef<string | null>(null) // dernière valeur connue du compte, ou envoyée

  useEffect(() => {
    current.current = options
  })
  useEffect(() => {
    const { value, initial, merge, onOpen } = current.current
    if (account === undefined) {
      if (now !== first.current) setInAccount(key, false) // changé avant la réponse du compte, ou sans lui
      return
    }
    if (sent.current === null) {
      const opening = openingValue(account, value, isInAccount(key), initial, merge)
      sent.current = JSON.stringify(account ?? initial)
      if (JSON.stringify(opening) !== now) return onOpen(opening) // l'effet revient avec cette valeur
    }
    if (now === sent.current) return setInAccount(key, true)
    sent.current = now
    setInAccount(key, false) // jusqu'à l'enregistrement : s'il échoue, la prochaine ouverture réessaie
    save({ [key]: value })
      .then(() => sent.current === now && setInAccount(key, true))
      .catch((error: Error) => current.current.onError(error))
  }, [key, account, now])
}

/** Efface tout ce que le site garde dans ce navigateur, après la suppression du compte. */
export function forgetDevice() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('openterm.')) localStorage.removeItem(key)
  } catch {
    /* stockage indisponible : rien à effacer */
  }
}
