import { useEffect, useRef } from 'react'
import type { Account } from '../api'
import { leavePage } from '../hooks'
import { t } from '../i18n'
import { Avatar } from './Avatar'

/** Page du profil (« #profile »), à la place des panneaux. Chaque groupe de réglages est une « section ». */
export function Profile({ user }: { user: Account }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])

  return (
    <main className="page">
      <div className="page-body">
        <button className="link-btn" onClick={leavePage}>← {t('account.back')}</button>
        <header>
          <Avatar picture={user.picture} />
          <h1 ref={title} tabIndex={-1}>{t('account.profile')}</h1>
        </header>
        <section>
          <h2>{t('account.section')}</h2>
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
          <a className="page-action" href="/auth/logout">{t('account.sign_out')}</a>
        </section>
      </div>
    </main>
  )
}
