import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { PANELS, PRESETS, isModified, type LayoutState, type PanelId, type PresetName } from '../layout'

interface Props {
  state: LayoutState
  /** Nom affiché d'une disposition (traduit pour les modèles). */
  nameOf: (name: string) => string
  open: boolean
  onOpen: (open: boolean) => void
  onLoad: (name: string) => void
  onSave: (name: string) => void
  onDelete: (name: string) => void
  onToggle: (id: PanelId) => void
  onLock: () => void
  onReset: () => void
}

/** Menu « DISPOSITION » de la barre du haut : charger, enregistrer, masquer des panneaux. */
export function LayoutMenu({ state, nameOf, open, onOpen, onLoad, onSave, onDelete, onToggle, onLock, onReset }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [name, setName] = useState('')
  const modified = isModified(state)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open, onOpen])

  const visible = new Set(state.items.map((it) => it.i))
  const save = () => {
    const n = name.trim().toUpperCase()
    if (!n) return
    onSave(n)
    setName('')
  }

  return (
    <div className="lyt" ref={ref}>
      <button className={`lyt-btn ${open ? 'on' : ''}`} onClick={() => onOpen(!open)} title={t('layout.button_title')}>
        {state.locked ? '🔒 ' : ''}{t('layout.button')} · <b>{nameOf(state.name)}</b>
        {modified ? '*' : ''} ▾
      </button>
      {open && (
        <div className="lyt-menu" onKeyDown={(e) => e.key === 'Escape' && onOpen(false)}>
          <div className="lyt-section">{t('layout.templates')}</div>
          {(Object.keys(PRESETS) as PresetName[]).map((n) => (
            <button key={n} className={`lyt-item ${n === state.name ? 'on' : ''}`} onClick={() => onLoad(n)}>
              <b>{nameOf(n)}</b> <span className="dim">{t(`preset.${n}.about`)}</span>
            </button>
          ))}
          <div className="lyt-section">{t('layout.mine')}</div>
          {Object.keys(state.saved).length === 0 && <div className="lyt-empty dim">{t('layout.none')}</div>}
          {Object.keys(state.saved).map((n) => (
            <div key={n} className={`lyt-item saved ${n === state.name ? 'on' : ''}`}>
              <button onClick={() => onLoad(n)}>
                <b>{n}</b>
              </button>
              <button className="lyt-del" title={t('layout.delete', { name: n })} onClick={() => onDelete(n)}>
                ×
              </button>
            </div>
          ))}
          <form
            className="lyt-save"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <input
              value={name}
              placeholder={t('layout.name_placeholder')}
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button type="submit" disabled={!name.trim()}>
              {t('layout.save')}
            </button>
          </form>
          <div className="lyt-section">{t('layout.panels')}</div>
          {PANELS.map((id) => (
            <label key={id} className="lyt-check">
              <input
                type="checkbox"
                checked={visible.has(id)}
                disabled={id === 'MAIN'}
                onChange={() => onToggle(id)}
              />
              {t(`panel.${id}`)}
            </label>
          ))}
          <div className="lyt-actions">
            <button onClick={onLock}>{state.locked ? t('layout.unlock') : t('layout.lock')}</button>
            <button onClick={onReset} disabled={!modified} title={t('layout.undo_title')}>
              {t('layout.undo')}
            </button>
          </div>
          <p className="dim lyt-help">
            {t('layout.help')}
          </p>
        </div>
      )}
    </div>
  )
}
