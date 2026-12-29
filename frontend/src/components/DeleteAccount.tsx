import { useEffect, useRef, useState } from 'react'
import { api, CONTACT, type Account } from '../api'
import { ApiError, errorText } from '../errors'
import { getLang, rich, t } from '../i18n'

/** Suppression du compte. Le serveur demande de s'être identifié depuis peu, puis on coche une case et on confirme. */
export function DeleteAccount({ user, onDeleted }: { user: Account; onDeleted: () => void }) {
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const confirmed = user.confirmed && !(error instanceof ApiError && error.detail.code === 'confirm_identity')

  const remove = () => {
    setBusy(true)
    setError(null)
    api.deleteAccount().then(onDeleted, (e: Error) => {
      setError(e)
      setBusy(false)
    })
  }

  return (
    <section>
      <h2>{t('delete.title')}</h2>
      {!user.deletable && <p>{rich('delete.by_email', { address: <a href={`mailto:${CONTACT}`}>{CONTACT}</a> })}</p>}
      {user.deletable && <p>{t('delete.effect')}</p>}
      {user.deletable && !confirmed && (
        <>
          <p>{t('account.sign_in_first')}</p>
          <a className="page-action" href={`/auth/login?confirm=1&lang=${getLang()}`}>{t('account.sign_in_again')}</a>
        </>
      )}
      {user.deletable && confirmed && (
        // La frappe reste ici : ailleurs, elle va à la ligne de commande.
        <div onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}>
          <label className="page-check">
            <input type="checkbox" checked={sure} disabled={busy} onChange={(e) => setSure(e.target.checked)} />
            {t('delete.sure')}
          </label>
          <button className="page-action danger" disabled={!sure || busy} onClick={remove}>
            {t(busy ? 'delete.busy' : 'delete.confirm')}
          </button>
        </div>
      )}
      <p role="alert" className="page-error">{error && errorText(error)}</p>
    </section>
  )
}

/** Remplace toute l'interface une fois le compte supprimé. Le lien ferme aussi la session d'Auth0. */
export function Deleted() {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])
  return (
    <main className="page-body page-done">
      <h1 ref={title} tabIndex={-1}>{t('delete.done')}</h1>
      <p>{t('delete.done_text')}</p>
      <a className="page-action" href="/auth/logout">{t('delete.leave')}</a>
    </main>
  )
}
