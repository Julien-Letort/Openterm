import type { Ref } from 'react'
import { t } from '../i18n'

/** Avant d'ouvrir Ybug, dont le formulaire ne le dit pas : ce qui part avec un avis. Ybug n'est contacté qu'ensuite. */
export function FeedbackNotice({ ref, onContinue }: { ref: Ref<HTMLDialogElement>; onContinue: () => void }) {
  return (
    <dialog className="sign-up" ref={ref} aria-labelledby="feedback-title"
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <form method="dialog" onSubmit={(e) => (e.nativeEvent as SubmitEvent).submitter?.hasAttribute('data-continue') && onContinue()}>
        <header>
          <h1 id="feedback-title">{t('demo.feedback')}</h1>
          <button type="button" className="demo-close" aria-label={t('demo.close')}
            onClick={(e) => e.currentTarget.closest('dialog')!.close()}>✕</button>
        </header>
        <p>{t('demo.feedback_service')}</p>
        <div>
          <p>{t('demo.feedback_sent')}</p>
          <ul>
            <li>{t('demo.feedback_yours')}</li>
            <li>{t('demo.feedback_context')}</li>
          </ul>
        </div>
        <p>{t('demo.feedback_opening')}</p>
        <p><b>{t('demo.feedback_avoid')}</b></p>
        <div className="sign-up-actions">
          <button className="demo-btn main" data-continue>{t('demo.feedback_continue')}</button>
          <button className="demo-btn">{t('demo.feedback_cancel')}</button>
        </div>
        <a href={t('privacy.page')} target="_blank" rel="noopener">{t('privacy.link')}</a>
      </form>
    </dialog>
  )
}
