import { useEffect, useRef, useState } from 'react'
import { api, type Account } from '../api'
import { usePolling } from '../hooks'
import { t } from '../i18n'

/** Bouton du profil, dans la barre du haut ; rien quand le serveur n'a pas de comptes. */
export function AccountMenu() {
  const { data } = usePolling(api.me, 0, [])
  const [open, setOpen] = useState(false)
  if (!data?.user) return null
  return (
    <>
      <button className="account" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('account.profile')}
      </button>
      {open && <Profile user={data.user} onClose={() => setOpen(false)} />}
    </>
  )
}

function Profile({ user, onClose }: { user: Account; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close() // rend le focus au bouton
  }, [])

  return (
    <dialog
      ref={ref}
      className="help profile"
      aria-labelledby="profile-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()} // le fond, pas le contenu
      onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} // sinon l'écran ouvert se ferme aussi
    >
      <header>
        <span id="profile-title">{t('account.profile')}</span>
        <button aria-label={t('account.close')} onClick={onClose}>×</button>
      </header>
      <dl>
        {user.name && (
          <>
            <dt>{t('account.name')}</dt>
            <dd>{user.name}</dd>
          </>
        )}
        <dt>{t('account.email')}</dt>
        <dd>{user.email}</dd>
      </dl>
      <a className="sign-out" href="/auth/logout">{t('account.sign_out')}</a>
    </dialog>
  )
}
