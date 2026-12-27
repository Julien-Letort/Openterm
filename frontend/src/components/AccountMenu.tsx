import { useEffect, useRef, useState } from 'react'
import type { Account } from '../api'
import { t } from '../i18n'
import { Avatar } from './Avatar'

/** Bouton rond en haut à droite, et son menu : ouvrir le profil, se déconnecter. */
export function AccountMenu({ user, onProfile }: { user: Account; onProfile: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    menu.current?.focus() // Safari ne donne pas le focus au bouton cliqué, et Échap passerait à côté
    const close = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  return (
    <div
      className="account"
      ref={root}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation() // sinon l'écran ouvert se ferme aussi
        setOpen(false)
        button.current?.focus()
      }}
    >
      <button ref={button} className={`account-btn ${open ? 'on' : ''}`} aria-label={t('account.section')}
        title={t('account.section')} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Avatar picture={user.picture} />
      </button>
      {open && (
        <div className="account-menu" ref={menu} role="group" aria-label={t('account.section')} tabIndex={-1}>
          <p>
            {user.name && <b>{user.name}</b>}
            <span className="dim">{user.email}</span>
          </p>
          <a href="#profile" onClick={() => {
            setOpen(false)
            onProfile()
          }}>
            {t('account.profile')}
          </a>
          <a href="/auth/logout">{t('account.sign_out')}</a>
        </div>
      )}
    </div>
  )
}
