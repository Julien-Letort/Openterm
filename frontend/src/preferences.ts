import { api, type Account } from './api'
import { isLang, savedLang, setLang, type Lang } from './i18n'

let last: Promise<unknown> = Promise.resolve()

/** Change la langue tout de suite, puis l'enregistre avec le compte. L'erreur dit qu'elle reste sur cet appareil. */
export function chooseLang(lang: Lang): Promise<unknown> {
  setLang(lang)
  // L'un après l'autre : le dernier choix doit être le dernier enregistré.
  last = last.catch(() => {}).then(() => api.savePreferences({ lang }))
  return last
}

/** À l'ouverture : le compte décide. S'il n'a encore rien, il reçoit le choix déjà fait sur cet appareil. */
export function applyPreferences({ preferences }: Account) {
  if (!preferences) return // base de données injoignable : on garde les choix de cet appareil
  const here = savedLang()
  if (preferences.lang) setLang(preferences.lang)
  else if (isLang(here)) chooseLang(here).catch(() => {}) // nouvel essai à la prochaine ouverture
}

/** Efface tout ce que le site garde dans ce navigateur, après la suppression du compte. */
export function forgetDevice() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('openterm.')) localStorage.removeItem(key)
  } catch {
    /* stockage indisponible : rien à effacer */
  }
}
