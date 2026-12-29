import { useEffect, useRef, useState } from 'react'
import type { Account } from '../api'
import { errorText } from '../errors'
import { leavePage } from '../hooks'
import { t, type Lang } from '../i18n'
import { chooseLang } from '../preferences'
import { Avatar } from './Avatar'
import { DeleteAccount } from './DeleteAccount'
import { LanguageMenu } from './LanguageMenu'

/** Page du profil (« #profile »), à la place des panneaux. Chaque groupe de réglages est une « section ». */
export function Profile({ user, onDeleted }: { user: Account; onDeleted: () => void }) {
  const title = useRef<HTMLHeadingElement>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => title.current?.focus(), [])

  const choose = (lang: Lang) => {
    setError(null)
    chooseLang(lang).catch(setError)
  }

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
        <section>
          <h2>{t('account.preferences')}</h2>
          <dl>
            <dt>{t('language.title')}</dt>
            <dd><LanguageMenu full onChoose={choose} /></dd>
          </dl>
          <p role="status" className="page-error">{error && errorText(error)}</p>
        </section>
        <DeleteAccount user={user} onDeleted={onDeleted} />
      </div>
    </main>
  )
}
