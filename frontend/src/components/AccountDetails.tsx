import { useState, type FormEvent } from 'react'
import { api, type Account } from '../api'
import { errorText } from '../errors'
import { getLang, t } from '../i18n'

type Field = 'name' | 'email'

interface Props {
  user: Account
  onEdited: (changes: Partial<Account>) => void
}

/** Nom, adresse et mot de passe. Auth0 envoie les liens : aucun mot de passe ne passe par ici. */
export function AccountDetails({ user, onEdited }: Props) {
  const [editing, setEditing] = useState<Field | null>(null)
  const [value, setValue] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState<Error | null>(null)

  const edit = (field: Field | null) => {
    setEditing(field)
    setValue(field === 'name' ? (user.name ?? '') : '')
    setAgain('')
    setDone('')
    setError(null)
  }
  const send = (request: Promise<unknown>, onDone: () => void) => {
    setBusy(true)
    setDone('')
    setError(null)
    request.then(onDone).catch(setError).finally(() => setBusy(false))
  }
  const text = value.trim()
  const differs = editing === 'email' && again !== '' && again.trim().toLowerCase() !== text.toLowerCase()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (editing === 'name') {
      send(api.changeName(text), () => {
        edit(null)
        onEdited({ name: text })
        setDone(t('account.name_changed'))
      })
    } else if (!differs) {
      send(api.changeEmail(text), () => {
        edit(null)
        onEdited({ email: text.toLowerCase(), unconfirmed: true })
      })
    }
  }
  const sendLink = () =>
    send(api.sendPasswordLink(), () => setDone(t('account.password_sent', { email: user.email })))

  const change = (field: Field) =>
    user.editable && editing !== field && (
      <button className="link-btn" disabled={busy} aria-label={t(`account.change_${field}`)} onClick={() => edit(field)}>
        {t('account.change')}
      </button>
    )

  return (
    <>
      <dl>
        {(user.name || user.editable) && (
          <>
            <dt>{t('account.name')}</dt>
            <dd>{user.name ?? '—'} {change('name')}</dd>
          </>
        )}
        <dt>{t('account.email')}</dt>
        <dd>{user.email} {change('email')}</dd>
        {user.password && !user.unconfirmed && (
          <>
            <dt>{t('account.password')}</dt>
            <dd><button className="link-btn" disabled={busy} onClick={sendLink}>{t('account.password_link')}</button></dd>
          </>
        )}
      </dl>
      {user.password === false && <p className="dim">{t('account.by_google')}</p>}
      {user.unconfirmed && <p role="note" className="page-note">{t('account.unconfirmed', { email: user.email })}</p>}
      {editing && (
        <form
          className="page-form"
          onSubmit={submit}
          onKeyDown={(e) => {
            e.stopPropagation() // sinon la frappe va à la ligne de commande, et Échap quitte le profil
            if (e.key === 'Escape') edit(null)
          }}
        >
          {editing === 'email' && !user.confirmed ? (
            <>
              <p>{t('account.sign_in_first')}</p>
              <a className="page-action" href={`/auth/login?confirm=1&lang=${getLang()}`}>{t('account.sign_in_again')}</a>
            </>
          ) : (
            <>
              {editing === 'email' && <p>{t('account.email_effect')}</p>}
              <label>
                {t(editing === 'name' ? 'account.name' : 'account.new_email')}
                <input autoFocus required value={value} type={editing === 'email' ? 'email' : 'text'}
                  maxLength={editing === 'name' ? 100 : 254} autoComplete={editing === 'name' ? 'name' : 'email'}
                  onChange={(e) => setValue(e.target.value)} />
              </label>
              {editing === 'email' && (
                <label>
                  {t('account.new_email_again')}
                  <input required type="email" value={again} autoComplete="off" aria-invalid={differs}
                    onChange={(e) => setAgain(e.target.value)} />
                </label>
              )}
              {differs && <p className="page-error">{t('account.emails_differ')}</p>}
              <button className="page-action" disabled={busy || !text || differs || (editing === 'email' && !again)}>
                {t('account.save')}
              </button>
            </>
          )}{' '}
          <button type="button" className="page-action" onClick={() => edit(null)}>{t('account.cancel')}</button>
        </form>
      )}
      <p aria-live="polite">{done}</p>
      <p role="alert" className="page-error">{error && errorText(error)}</p>
    </>
  )
}
