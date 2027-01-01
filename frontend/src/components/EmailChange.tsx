import { useState, type FormEvent } from 'react'
import { api, type Account } from '../api'
import { ApiError, errorText } from '../errors'
import { getLang, t } from '../i18n'

interface Props {
  user: Account
  onEdited: (changes: Partial<Account>) => void
  onDone: () => void
  onCancel: () => void
}

/** Nouvelle adresse e-mail, puis le code qu'elle a reçu. Rien ne change avant le bon code. */
export function EmailChange({ user, onEdited, onDone, onCancel }: Props) {
  const pending = user.email_pending
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const code = error instanceof ApiError ? error.detail.code : ''
  const confirmed = user.confirmed && code !== 'confirm_identity'

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const text = value.trim()
    const request = pending ? api.confirmEmail(text, getLang()) : api.changeEmail(text, getLang())
    request
      .then(() => {
        setValue('')
        if (!pending) return onEdited({ email_pending: text.toLowerCase() })
        onEdited({ email: pending, email_pending: null })
        onDone()
      })
      .catch((e: Error) => {
        setError(e)
        // Ce code ne servira plus : on revient au choix de l'adresse.
        if (e instanceof ApiError && ['email_code_expired', 'email_taken'].includes(e.detail.code)) {
          setValue('')
          onEdited({ email_pending: null })
        }
      })
      .finally(() => setBusy(false))
  }

  return (
    <>
      {!pending && !confirmed ? (
        <>
          <p>{t('account.sign_in_first')}</p>
          <p>
            <a className="page-action" href={`/auth/login?confirm=1&lang=${getLang()}`}>{t('account.sign_in_again')}</a>{' '}
            <button type="button" className="page-action" onClick={onCancel}>{t('account.cancel')}</button>
          </p>
        </>
      ) : (
        <form
          className="page-form"
          onSubmit={submit}
          onKeyDown={(e) => {
            e.stopPropagation() // sinon la frappe va à la ligne de commande, et Échap quitte le profil
            if (e.key === 'Escape') onCancel()
          }}
        >
          <p role="status">{pending ? t('account.email_sent', { email: pending }) : t('account.email_effect')}</p>
          {pending ? (
            <label key="code">
              {t('account.email_code')}
              <input autoFocus required value={value} maxLength={20} inputMode="numeric" autoComplete="one-time-code"
                onChange={(e) => setValue(e.target.value)} />
            </label>
          ) : (
            <label key="email">
              {t('account.new_email')}
              <input autoFocus required type="email" value={value} maxLength={254} autoComplete="email"
                onChange={(e) => setValue(e.target.value)} />
            </label>
          )}
          <button className="page-action" disabled={busy || !value.trim()}>
            {t(pending ? 'account.email_confirm' : 'account.email_send')}
          </button>{' '}
          {pending && (
            <button type="button" className="page-action" disabled={busy} onClick={() => {
              setValue('')
              setError(null)
              onEdited({ email_pending: null })
            }}>
              {t('account.email_other')}
            </button>
          )}{' '}
          <button type="button" className="page-action" onClick={onCancel}>{t('account.cancel')}</button>
        </form>
      )}
      <p role="alert" className="page-error">{error && errorText(error)}</p>
    </>
  )
}
