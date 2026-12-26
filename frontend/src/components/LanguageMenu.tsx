import { LANGUAGES, setLang, t, useLang, type Lang } from '../i18n'

/** Choix de la langue, dans la barre du haut. */
export function LanguageMenu() {
  const lang = useLang()
  return (
    <span className="periods langs" role="group" aria-label={t('language.title')}>
      {(Object.keys(LANGUAGES) as Lang[]).map((code) => (
        <button key={code} className={code === lang ? 'on' : ''} aria-pressed={code === lang} lang={code}
          title={LANGUAGES[code].name} onClick={() => setLang(code)}>
          {code.toUpperCase()}
        </button>
      ))}
    </span>
  )
}
