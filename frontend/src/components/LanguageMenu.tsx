import { LANGUAGES, setLang, t, useLang, type Lang } from '../i18n'

interface Props {
  /** Noms complets (page du profil) au lieu des codes (barre du haut). */
  full?: boolean
  onChoose?: (lang: Lang) => void
}

/** Choix de la langue : dans le profil, ou dans la barre du haut quand le serveur n'a pas de comptes. */
export function LanguageMenu({ full = false, onChoose = (lang) => setLang(lang) }: Props) {
  const lang = useLang()
  return (
    <span className="periods langs" role="group" aria-label={t('language.title')}>
      {(Object.keys(LANGUAGES) as Lang[]).map((code) => (
        <button key={code} className={code === lang ? 'on' : ''} aria-pressed={code === lang} lang={code}
          title={full ? undefined : LANGUAGES[code].name} onClick={() => onChoose(code)}>
          {full ? LANGUAGES[code].name : code.toUpperCase()}
        </button>
      ))}
    </span>
  )
}
