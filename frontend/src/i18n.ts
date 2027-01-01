import { createElement, Fragment, useSyncExternalStore, type ReactNode } from 'react'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'

/**
 * Langues de l'interface.
 *
 * Tous les textes sont dans locales/*.json, avec les mêmes clés dans chaque fichier. Pour ajouter
 * une langue : son fichier, puis une ligne dans LANGUAGES et dans CATALOGS.
 */

export type Key = keyof typeof fr
export type Params = Record<string, string | number>
/** Texte à traduire au moment de l'afficher. */
export interface Message {
  key: Key
  params?: Params
}

export const LANGUAGES = {
  fr: { name: 'Français', locale: 'fr-FR' },
  en: { name: 'English', locale: 'en-US' },
  es: { name: 'Español', locale: 'es-ES' },
} as const
export type Lang = keyof typeof LANGUAGES

export const CATALOGS: Record<Lang, Record<Key, string>> = { fr, en, es }

const STORAGE = 'openterm.lang'
export const isLang = (v: unknown): v is Lang => typeof v === 'string' && Object.hasOwn(LANGUAGES, v)

/** Langue enregistrée, sinon la première langue du navigateur que l'on connaît, sinon l'anglais. */
export function pickLang(saved: string | null, browser: readonly string[]): Lang {
  if (isLang(saved)) return saved
  return browser.map((l) => l.slice(0, 2).toLowerCase()).find(isLang) ?? 'en'
}

/** Langue choisie sur cet appareil ; null si on suit celle du navigateur. */
export function savedLang(): string | null {
  try {
    return localStorage.getItem(STORAGE)
  } catch {
    return null // stockage indisponible
  }
}

let current: Lang = pickLang(savedLang(), globalThis.navigator?.languages ?? [])
const listeners = new Set<() => void>()

const markPage = () => {
  if (typeof document !== 'undefined') document.documentElement.lang = current
}
markPage()

/** `keep` : retenir ce choix sur cet appareil. */
export function setLang(lang: Lang, keep = true) {
  current = lang
  try {
    if (keep) localStorage.setItem(STORAGE, lang)
  } catch {
    /* navigation privée : la langue ne sera pas conservée */
  }
  markPage()
  listeners.forEach((notify) => notify())
}

export const getLang = () => current
export const locale = () => LANGUAGES[current].locale

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

/** Langue affichée ; le composant est redessiné quand elle change. */
export const useLang = () => useSyncExternalStore(subscribe, getLang)

export function t(key: Key, params: Params = {}): string {
  return CATALOGS[current][key].replace(/\{(\w+)\}/g, (hole, name) => String(params[name] ?? hole))
}

/** Comme t(), avec des éléments React à la place des paramètres. */
export function rich(key: Key, params: Record<string, ReactNode>): ReactNode[] {
  return CATALOGS[current][key]
    .split(/\{(\w+)\}/)
    .map((part, i) => createElement(Fragment, { key: i }, i % 2 ? params[part] : part))
}

/** Forme au singulier ou au pluriel : clés « base.one » et « base.other ». */
export function plural(base: 'watch.count' | 'markets.count' | 'strategy.years', n: number): string {
  return t(`${base}.${new Intl.PluralRules(locale()).select(n) === 'one' ? 'one' : 'other'}`, { n })
}

/** Texte désigné par un code du serveur ; `fallback` si ce code n'est pas (encore) traduit. */
export function label(key: string, fallback: string): string {
  return key in CATALOGS[current] ? t(key as Key) : fallback
}

/** Nom d'un titre : traduit s'il change selon la langue (or, cuivre…), sinon celui du serveur. */
export const securityName = (symbol: string, name?: string | null) => label(`name.${symbol}`, name || symbol)

/** Nom à afficher à côté du symbole : vide s'il le répète. */
export function subtitle(symbol: string, name?: string | null): string {
  const text = securityName(symbol, name)
  return text === symbol ? '' : text
}

export const sourceName = (source: string) => label(`source.${source}`, source)

/** Maturités « 10Y », « 2Y - 10Y » : l'année s'abrège en A en français et en espagnol. */
export const tenor = (code: string) => code.replace(/(\d+)Y/g, (_, n) => t('common.years_short', { n }))
