import { useEffect, useRef, useState } from 'react'
import type { Account } from '../api'
import { errorText } from '../errors'
import { leavePage } from '../hooks'
import { t } from '../i18n'
import { chooseDateFormat, chooseLang } from '../preferences'
import { AccountDetails } from './AccountDetails'
import { Avatar } from './Avatar'
import { DateFormatMenu } from './DateFormatMenu'
import { DeleteAccount } from './DeleteAccount'
import { LanguageMenu } from './LanguageMenu'
import { PictureEditor } from './PictureEditor'

interface Props {
  user: Account
  /** Changements déjà enregistrés par le serveur, à montrer partout. */
  onEdited: (changes: Partial<Account>) => void
  onDeleted: () => void
}

/** Page du profil (« #profile »), à la place des panneaux. Chaque groupe de réglages est une « section ». */
export function Profile({ user, onEdited, onDeleted }: Props) {
  const title = useRef<HTMLHeadingElement>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => title.current?.focus(), [])

  const keep = (saving: Promise<unknown>) => {
    setError(null)
    saving.catch(setError)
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
          {user.own_picture != null && <PictureEditor user={user} onEdited={onEdited} />}
          <AccountDetails user={user} onEdited={onEdited} />
          <a className="page-action" href="/auth/logout">{t('account.sign_out')}</a>
        </section>
        <section>
          <h2>{t('account.preferences')}</h2>
          <dl>
            <dt>{t('language.title')}</dt>
            <dd><LanguageMenu full onChoose={(lang) => keep(chooseLang(lang))} /></dd>
            <dt>{t('dates.title')}</dt>
            <dd><DateFormatMenu onChoose={(format) => keep(chooseDateFormat(format))} /></dd>
          </dl>
          <p role="status" className="page-error">{error && errorText(error)}</p>
        </section>
        <DeleteAccount user={user} onDeleted={onDeleted} />
      </div>
    </main>
  )
}
