import { useEffect, useRef, useState, type RefObject } from 'react'
import type { DrawingLayer } from '../ta/DrawingLayer'
import {
  DRAWING_COLOR, MAX_DRAWINGS, POINTS, loadDrawings, saveDrawings, type Drawing, type Point, type Tool,
} from '../ta/drawings'

const DRAFT = -1 // identifiant du dessin en cours

interface Options {
  box: RefObject<HTMLDivElement | null>
  layer: DrawingLayer
  /** Titre dont les bougies sont affichées ; absent pendant le chargement. */
  symbol: string | undefined
  times: number[]
  tool: Tool | null
  onTool: (tool: Tool | null) => void
  onFocus: () => void
  /** Largeur et hauteur du cadre du cours, sans les axes ni les indicateurs. */
  area: () => [number, number]
}

/** Dessins du titre affiché : création, sélection, déplacement et enregistrement. */
export function useDrawings({ box, layer, symbol, times, tool, onTool, onFocus, area }: Options) {
  const [drawings, setDrawings] = useState<Drawing[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [draft, setDraft] = useState<Drawing | null>(null)
  /** Note dont on saisit le texte. */
  const [editing, setEditing] = useState<number | null>(null)

  useEffect(() => {
    setDrawings(symbol ? loadDrawings(symbol) : [])
    setSelected(null)
    setDraft(null)
    setEditing(null)
  }, [symbol])
  useEffect(() => setDraft(null), [tool])

  const commit = (list: Drawing[]) => {
    setDrawings(list)
    if (symbol) saveDrawings(symbol, list)
  }
  const update = (id: number, change: Partial<Drawing>) => commit(drawings.map((d) => (d.id === id ? { ...d, ...change } : d)))
  const remove = (id: number) => {
    commit(drawings.filter((d) => d.id !== id))
    setSelected(null)
    setEditing(null)
  }
  const clear = () => {
    commit([])
    setSelected(null)
    setEditing(null)
  }
  const setText = (id: number, text: string) => {
    if (text.trim()) update(id, { text: text.trim() })
    else remove(id)
    setEditing(null)
  }

  useEffect(() => {
    layer.show(draft ? [...drawings, draft] : drawings, draft ? DRAFT : selected, times)
  }, [layer, drawings, draft, selected, times])

  // Geste en cours : points posés du nouveau dessin, ou déplacement d'un dessin.
  const gesture = useRef<{ placed: number; x: number; y: number } | null>(null)
  const drag = useRef<{ id: number; handle?: number; x: number; y: number; from: Point[]; list: Drawing[]; moved: boolean } | null>(null)

  const finish = (d: Drawing) => {
    gesture.current = null
    setDraft(null)
    onTool(null)
    if (drawings.length >= MAX_DRAWINGS) return
    const id = Math.max(0, ...drawings.map((x) => x.id)) + 1
    commit([...drawings, { ...d, id }])
    setSelected(id)
    if (d.tool === 'text') setEditing(id)
  }

  const position = (e: MouseEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  /** Renvoie vrai si le geste est pour un dessin, et non pour le graphique. */
  const down = (e: MouseEvent): boolean => {
    if (e.button !== 0 || !symbol || (e.target as Element).closest('.draw-ui')) return false
    const [x, y] = position(e)
    const [w, h] = area()
    if (x > w || y > h) return false // axes et indicateurs : gestes habituels du graphique
    if (tool) {
      e.stopPropagation() // le graphique ne doit pas défiler
      e.preventDefault() // sinon le navigateur retire aussitôt le focus au champ de la note
      ;(document.activeElement as HTMLElement | null)?.blur()
      onFocus()
      const p = layer.pointAt(x, y)
      if (!p) return true
      const n = POINTS[tool]
      const placed = draft && gesture.current ? gesture.current.placed : 0
      const points = Array.from({ length: n }, (_, i) => (i < placed ? draft!.points[i] : p))
      const next: Drawing = { id: DRAFT, tool, points, color: DRAWING_COLOR }
      if (placed + 1 >= n) {
        finish(next)
        return true
      }
      gesture.current = { placed: placed + 1, x, y }
      setDraft(next)
      return true
    }
    const hit = layer.hit(x, y)
    setSelected(hit?.id ?? null)
    if (!hit) return false
    e.stopPropagation()
    onFocus()
    drag.current = { ...hit, x, y, from: drawings.find((d) => d.id === hit.id)!.points, list: drawings, moved: false }
    return true
  }

  const move = (e: MouseEvent) => {
    if (!box.current) return
    const [x, y] = position(e)
    if (draft && gesture.current) {
      const p = layer.pointAt(x, y)
      const { placed } = gesture.current
      if (p) setDraft({ ...draft, points: draft.points.map((q, i) => (i < placed ? q : p)) })
      return
    }
    const g = drag.current
    if (g) {
      const bars = (layer.indexAt(x) ?? 0) - (layer.indexAt(g.x) ?? 0)
      const points = g.from.map((p, i) => {
        if (g.handle === undefined) return layer.shift(p, bars, y - g.y)
        return i === g.handle ? layer.pointAt(x, y) : p
      })
      if (Math.hypot(x - g.x, y - g.y) > 2) g.moved = true
      if (!g.moved || points.some((p) => p === null)) return
      g.list = g.list.map((d) => (d.id === g.id ? { ...d, points: points as Point[] } : d))
      setDrawings(g.list)
      return
    }
    const [w, h] = area()
    const over = !tool && x >= 0 && y >= 0 && x <= w && y <= h ? layer.hit(x, y) : null
    box.current.classList.toggle('grab', over !== null)
  }

  const up = (e: MouseEvent) => {
    const g = drag.current
    drag.current = null
    if (g?.moved) commit(g.list)
    // Un point posé en faisant glisser la souris, comme avec un crayon.
    if (!draft || !gesture.current || !box.current) return
    const [x, y] = position(e)
    if (Math.hypot(x - gesture.current.x, y - gesture.current.y) < 6) return
    if (gesture.current.placed + 1 >= POINTS[draft.tool]) finish(draft)
    else gesture.current = { placed: gesture.current.placed + 1, x, y }
  }

  const key = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      if (e.key !== 'Escape' || !tool) return
    }
    if (e.key === 'Escape' && (tool || selected !== null)) {
      gesture.current = null
      setDraft(null)
      setSelected(null)
      onTool(null)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
      e.preventDefault()
      remove(selected)
    }
  }

  // Les écouteurs restent en place ; ils appellent toujours les dernières versions des fonctions.
  const handlers = useRef({ down, move, up, key })
  useEffect(() => {
    handlers.current = { down, move, up, key }
  })
  useEffect(() => {
    const el = box.current!
    const onDown = (e: MouseEvent) => handlers.current.down(e)
    const onMove = (e: MouseEvent) => handlers.current.move(e)
    const onUp = (e: MouseEvent) => handlers.current.up(e)
    const onKey = (e: KeyboardEvent) => handlers.current.key(e)
    // Au doigt, le graphique retient les événements de souris : on suit le doigt directement, et on ne
    // lui laisse que les gestes qui ne concernent pas un dessin.
    let ours = false
    const onFinger = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !e.isPrimary) return
      if (e.type === 'pointerdown') ours = handlers.current.down(e)
      else if (!ours) return
      else if (e.type === 'pointermove') handlers.current.move(e)
      else {
        handlers.current.up(e)
        ours = false
      }
    }
    const onTouch = (e: TouchEvent) => {
      if (!ours) return
      e.stopPropagation()
      e.preventDefault() // ni défilement, ni événements de souris en double
    }
    el.addEventListener('pointerdown', onFinger, true)
    el.addEventListener('touchstart', onTouch, { capture: true, passive: false })
    window.addEventListener('pointermove', onFinger)
    window.addEventListener('pointerup', onFinger)
    window.addEventListener('pointercancel', onFinger)
    el.addEventListener('mousedown', onDown, true) // avant le graphique
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('pointerdown', onFinger, true)
      el.removeEventListener('touchstart', onTouch, true)
      window.removeEventListener('pointermove', onFinger)
      window.removeEventListener('pointerup', onFinger)
      window.removeEventListener('pointercancel', onFinger)
      el.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey)
    }
  }, [box])

  const current = drawings.find((d) => d.id === selected) ?? null
  return { drawings, current, editing, setEditing, setText, update, remove, clear }
}
