import { useEffect, useRef, useState, type ReactNode } from 'react'
import ReactGridLayout, { type Layout } from 'react-grid-layout'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'
import { COLS, ROWS, withLimits, type Item, type PanelId } from '../layout'

const MARGIN = 2

interface Props {
  items: Item[]
  locked: boolean
  onChange: (items: Item[]) => void
  /** Appelé quand un déplacement est refusé faute de place. */
  onReject?: () => void
  panels: Record<PanelId, ReactNode>
}

/**
 * Grille de panneaux déplaçables (par leur barre de titre) et redimensionnables
 * (bords droit, bas et coin). La hauteur des lignes suit la fenêtre pour que
 * 24 lignes remplissent toujours l'écran.
 */
export function Workspace({ items, locked, onChange, onReject, panels }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  // Incrémenté pour recréer la grille à partir de la dernière disposition valide.
  const [epoch, setEpoch] = useState(0)

  const handleChange = (l: Layout) => {
    const next = l.map(({ i, x, y, w, h }) => ({ i: i as PanelId, x, y, w, h }))
    // La bibliothèque peut pousser des panneaux sous le bas de l'écran pour faire de la place :
    // on refuse ce déplacement, le panneau revient à sa place.
    if (next.some((it) => it.y + it.h > ROWS)) {
      setEpoch((e) => e + 1)
      onReject?.()
      return
    }
    onChange(next)
  }

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const rowHeight = size ? Math.max(12, (size.h - MARGIN * (ROWS + 1)) / ROWS) : 30

  return (
    <main ref={box} className={`workspace ${locked ? 'locked' : ''}`}>
      {size && (
        <ReactGridLayout
          key={epoch}
          width={size.w}
          layout={withLimits(items)}
          // maxRows : un panneau ne peut pas être poussé sous le bas de l'écran.
          gridConfig={{ cols: COLS, rowHeight, margin: [MARGIN, MARGIN], containerPadding: [MARGIN, MARGIN], maxRows: ROWS }}
          dragConfig={{ enabled: !locked, handle: '.panel-head', cancel: 'button, input, a, select, .no-drag' }}
          resizeConfig={{ enabled: !locked, handles: ['se', 'e', 's'] }}
          onLayoutChange={handleChange}
        >
          {items.map((it) => (
            <div key={it.i} className="cell">
              {panels[it.i]}
            </div>
          ))}
        </ReactGridLayout>
      )}
    </main>
  )
}
