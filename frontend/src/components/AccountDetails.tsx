import { useState, type FormEvent } from 'react'
import { api, type Account } from '../api'
import { errorText } from '../errors'
import { t } from '../i18n'
import { EmailChange } from './EmailChange'

interface Props {
  user: Account
  onEdited: (changes: Partial<Account>) => void
}

/** Nom, adresse et mot de passe. Auth0 envoie le lien : aucun mot de passe ne passe par ici. */
export function AccountDetails({ user, onEdited }: Props) {
  const [name, setName] = useState<string | null>(null) // null : pas en cours de modification
  const [changingEmail, setChangingEmail] = useState(!!user.email_pending) // page rechargée avant d'avoir saisi le code
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState<Error | null>(null)

  const edit = (value: string | null) => {
    setName(value)
    setChangingEmail(false)
    setDone('')
    setError(null)
  }
  const send = (request: Promise<unknown>, onDone: () => void) => {
    setBusy(true)
    setDone('')
    setError(null)
    request.then(onDone).catch(setError).finally(() => setBusy(false))
  }
  const text = (name ?? '').trim()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    send(api.changeName(text), () => {
      edit(null)
      onEdited({ name: text })
      setDone(t('account.name_changed'))
    })
  }
  const sendLink = () =>
    send(api.sendPasswordLink(), () => setDone(t('account.password_sent', { email: user.email })))

  return (
    <>
      <dl>
        {(user.name || user.editable) && (
          <>
            <dt>{t('account.name')}</dt>
            <dd>
              {user.name ?? '—'}{' '}
              {user.editable && name === null && (
                <button className="link-btn" disabled={busy} aria-label={t('account.change_name')}
                  onClick={() => edit(user.name ?? '')}>
                  {t('account.change')}
                </button>
              )}
            </dd>
          </>
        )}
        <dt>{t('account.email')}</dt>
        <dd>
          {user.email}{' '}
          {user.email_editable && !changingEmail && (
            <button className="link-btn" disabled={busy} aria-label={t('account.change_email')}
              onClick={() => {
                edit(null)
                setChangingEmail(true)
              }}>
              {t('account.change')}
            </button>
          )}
        </dd>
        {user.password && (
          <>
            <dt>{t('account.password')}</dt>
            <dd><button className="link-btn" disabled={busy} onClick={sendLink}>{t('account.password_link')}</button></dd>
          </>
        )}
      </dl>
      {user.password && <p className="dim">{t('account.password_effect')}</p>}
      {user.password === false && <p className="dim">{t('account.by_google')}</p>}
      {changingEmail && (
        <EmailChange user={user} onEdited={onEdited} onCancel={() => setChangingEmail(false)}
          onDone={() => {
            setChangingEmail(false)
            setDone(t('account.email_changed'))
          }} />
      )}
      {name !== null && (
        <form
          className="page-form"
          onSubmit={submit}
          onKeyDown={(e) => {
            e.stopPropagation() // sinon la frappe va à la ligne de commande, et Échap quitte le profil
            if (e.key === 'Escape') edit(null)
          }}
        >
          <label>
            {t('account.name')}
            <input autoFocus required value={name} maxLength={100} autoComplete="name"
              onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="page-action" disabled={busy || !text}>{t('account.save')}</button>{' '}
          <button type="button" className="page-action" onClick={() => edit(null)}>{t('account.cancel')}</button>
        </form>
      )}
      <p aria-live="polite">{done}</p>
      <p role="alert" className="page-error">{error && errorText(error)}</p>
    </>
  )
}
