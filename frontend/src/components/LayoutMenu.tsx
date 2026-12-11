import { useEffect, useRef, useState } from 'react'
import { PANELS, PRESETS, isModified, type LayoutState, type PanelId } from '../layout'

interface Props {
  state: LayoutState
  open: boolean
  onOpen: (open: boolean) => void
  onLoad: (name: string) => void
  onSave: (name: string) => void
  onDelete: (name: string) => void
  onToggle: (id: PanelId) => void
  onLock: () => void
  onReset: () => void
}

const PRESET_LABELS: Record<string, string> = {
  STANDARD: 'Disposition de départ',
  GRAPHIQUE: 'Graphique en grand',
  ÉCRANS: 'Écrans en grand, marchés et actualités',
  LECTURE: 'Fiche et actualités en grand',
}

/** Menu « DISPOSITION » de la barre du haut : charger, enregistrer, masquer des panneaux. */
export function LayoutMenu({ state, open, onOpen, onLoad, onSave, onDelete, onToggle, onLock, onReset }: Props) {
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
      <button className={`lyt-btn ${open ? 'on' : ''}`} onClick={() => onOpen(!open)} title="Dispositions des panneaux (LYT)">
        {state.locked ? '🔒 ' : ''}DISPOSITION · <b>{state.name}</b>
        {modified ? '*' : ''} ▾
      </button>
      {open && (
        <div className="lyt-menu" onKeyDown={(e) => e.key === 'Escape' && onOpen(false)}>
          <div className="lyt-section">MODÈLES</div>
          {Object.keys(PRESETS).map((n) => (
            <button key={n} className={`lyt-item ${n === state.name ? 'on' : ''}`} onClick={() => onLoad(n)}>
              <b>{n}</b> <span className="dim">{PRESET_LABELS[n]}</span>
            </button>
          ))}
          <div className="lyt-section">MES DISPOSITIONS</div>
          {Object.keys(state.saved).length === 0 && <div className="lyt-empty dim">Aucune pour l'instant.</div>}
          {Object.keys(state.saved).map((n) => (
            <div key={n} className={`lyt-item saved ${n === state.name ? 'on' : ''}`}>
              <button onClick={() => onLoad(n)}>
                <b>{n}</b>
              </button>
              <button className="lyt-del" title={`Supprimer ${n}`} onClick={() => onDelete(n)}>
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
              placeholder="Nom, ex. EUROPE"
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button type="submit" disabled={!name.trim()}>
              ENREGISTRER
            </button>
          </form>
          <div className="lyt-section">PANNEAUX AFFICHÉS</div>
          {PANELS.map((p) => (
            <label key={p.id} className="lyt-check">
              <input
                type="checkbox"
                checked={visible.has(p.id)}
                disabled={p.id === 'MAIN'}
                onChange={() => onToggle(p.id)}
              />
              {p.label}
            </label>
          ))}
          <div className="lyt-actions">
            <button onClick={onLock}>{state.locked ? 'DÉVERROUILLER' : 'VERROUILLER'}</button>
            <button onClick={onReset} disabled={!modified} title="Revenir à la version enregistrée de cette disposition">
              ANNULER LES CHANGEMENTS
            </button>
          </div>
          <p className="dim lyt-help">
            Déplacez un panneau par sa barre de titre, redimensionnez-le par ses bords. Commandes : LYT nom · LYT SAVE nom
            · LYT DEL nom · LYT RESET · LYT LOCK
          </p>
        </div>
      )}
    </div>
  )
}
