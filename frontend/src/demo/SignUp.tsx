import type { Ref } from 'react'
import { t, useLang } from '../i18n'

/** Avant de créer un compte : ce qu'il ouvre aujourd'hui, et ce qui n'existe que dans la démo. */
export function SignUp({ ref, home }: { ref: Ref<HTMLDialogElement>; home: string }) {
  const lang = useLang()
  return (
    <dialog className="sign-up" ref={ref} aria-labelledby="sign-up-title"
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <form method="dialog">
        <header>
          <h1 id="sign-up-title">{t('demo.sign_up')}</h1>
          <button className="demo-close" aria-label={t('demo.close')}>✕</button>
        </header>
        <p>{t('demo.account_opens')}</p>
        <dl>
          <div><dt>{t('demo.has_prices')}</dt><dd className="up">✓ {t('demo.ready')}</dd></div>
          <div><dt>{t('demo.has_options')}</dt><dd className="up">✓ {t('demo.ready')}</dd></div>
          <div><dt>{t('demo.has_modules')}</dt><dd className="ticker">{t('demo.only_here')}</dd></div>
        </dl>
        <p>{t('demo.not_kept')}</p>
        <div className="sign-up-actions">
          <a className="demo-btn main" href={`/auth/login?lang=${lang}&signup=1`}>{t('demo.sign_up')}</a>
          <button className="demo-btn">{t('demo.stay')}</button>
        </div>
        <a href={home}>{t('demo.home')}</a>
      </form>
    </dialog>
  )
}
