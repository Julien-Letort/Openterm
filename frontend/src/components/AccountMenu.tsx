import { api } from '../api'
import { usePolling } from '../hooks'
import { t } from '../i18n'

/** Déconnexion, dans la barre du haut ; rien quand le serveur n'a pas de comptes. */
export function AccountMenu() {
  const { data } = usePolling(api.me, 0, [])
  if (!data?.user) return null
  return (
    <a className="account" href="/auth/logout" title={t('account.signed_in', { email: data.user.email })}>
      {t('account.sign_out')}
    </a>
  )
}
