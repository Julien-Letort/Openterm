/**
 * Avis des visiteurs, avec capture d'écran annotée : Ybug, un service extérieur (#76). Dans la démo
 * seulement : le portefeuille y est inventé. Rien n'est demandé à Ybug avant d'ouvrir l'avis.
 */
import type { Lang } from './i18n'

const PROJECT = 'xqt9nkdtv4q0aq8cw264' // visible dans la page : ce n'est pas un secret
const SCRIPT = `https://widget.ybug.io/button/${PROJECT}.js`

/** Le site, les aperçus des pull requests, et un poste de développement : pas une copie du site, dont les avis nous arriveraient. */
export const takesFeedback = (host: string) => host === 'tradingdata.fr' || host === 'localhost' || /^openterm-pr-\d+-[a-z0-9-]+(\.[a-z0-9-]+)?\.run\.app$/.test(host)

interface Ybug { open: (step?: string) => void; destroy: () => void }
declare global {
  interface Window { Ybug?: Ybug; ybug_settings?: Record<string, unknown> }
}

const settings = (lang: Lang) => ({
  id: PROJECT,
  language_override: lang,
  hide_launcher: true, // on l'ouvre avec notre bouton
  type: true,
  email: true, // facultatif
  // Jamais la console ni le réseau : seulement ce que la personne a vu.
  console_log: false,
  network_log: false,
  color_scheme: 'dark',
  primary_color: '#ffa028', secondary_color: '#000000',
  dark_primary_color: '#ffa028', dark_secondary_color: '#000000',
})

let loaded: Lang | null = null
let loading: Promise<void> | null = null

function load(lang: Lang): Promise<void> {
  // Ybug ne lit sa langue qu'au démarrage.
  window.Ybug?.destroy()
  delete window.Ybug
  window.ybug_settings = settings(lang)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT
    script.onload = () => {
      script.remove()
      if (window.Ybug) resolve()
      else reject(new Error('Ybug'))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('Ybug'))
    }
    document.head.append(script)
  })
}

/** Ouvre le formulaire. Échoue si Ybug est injoignable, par exemple à cause d'un bloqueur. */
export async function openFeedback(lang: Lang): Promise<void> {
  if (loading) return loading
  if (loaded !== lang || !window.Ybug) {
    loading = load(lang)
    try {
      await loading
      loaded = lang
    } finally {
      loading = null
    }
  }
  window.Ybug!.open('feedback')
}
