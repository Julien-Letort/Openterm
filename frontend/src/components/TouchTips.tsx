import { useEffect, useState } from 'react'

const HOLD = 450 // ms
const ACTS = 'button, a, input, label, select, svg, canvas, .qrow, .sortable'

interface Tip {
  text: string
  x: number
  y: number
}

/**
 * Sur un écran tactile, montre les infobulles (« title ») qu'une souris affiche au survol :
 * appui long partout, ou simple toucher sur ce qui n'a pas d'autre action.
 */
export function TouchTips() {
  const [tip, setTip] = useState<Tip | null>(null)

  useEffect(() => {
    let timer = 0
    let start: { x: number; y: number } | null = null
    let held = false // l'appui long a montré l'infobulle : le clic qui suit ne doit rien déclencher

    const show = (target: EventTarget | null, x: number, y: number) => {
      const text = target instanceof Element && target.closest('[title]')?.getAttribute('title')
      if (text) setTip({ text, x, y })
      return !!text
    }
    const release = () => {
      clearTimeout(timer)
      start = null
    }
    const down = (e: PointerEvent) => {
      release()
      setTip(null)
      held = false
      if (e.pointerType !== 'touch') return
      const { target, clientX: x, clientY: y } = e
      start = { x, y }
      timer = window.setTimeout(() => {
        held = show(target, x, y)
      }, HOLD)
    }
    const move = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) release()
    }
    const click = (e: MouseEvent) => {
      if (held) {
        held = false
        e.preventDefault()
        e.stopPropagation()
      } else if ((e as PointerEvent).pointerType === 'touch' && e.target instanceof Element && !e.target.closest(ACTS)) {
        show(e.target, e.clientX, e.clientY)
      }
    }
    const menu = (e: Event) => {
      if (held) e.preventDefault()
    }
    const scroll = () => {
      release()
      setTip(null)
    }

    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('click', click, true)
    window.addEventListener('contextmenu', menu, true)
    window.addEventListener('scroll', scroll, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('contextmenu', menu, true)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [])

  if (!tip) return null
  // Au-dessus du doigt, ou en dessous en haut de l'écran.
  const above = tip.y > 120
  return (
    <div
      className="touch-tip"
      role="tooltip"
      style={{
        left: Math.max(8, Math.min(tip.x - 130, window.innerWidth - 268)),
        ...(above ? { bottom: window.innerHeight - tip.y + 24 } : { top: tip.y + 24 }),
      }}
    >
      {tip.text}
    </div>
  )
}
