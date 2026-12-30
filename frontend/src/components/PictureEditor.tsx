import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api, type Account, type Picture } from '../api'
import { MAX_ZOOM, centered, inside, moved, side, type Crop } from '../crop'
import { ApiError, errorText } from '../errors'
import { t } from '../i18n'

const CROP = 240 // côté du cadre à l'écran
const SENT = 512 // côté de l'image envoyée ; le serveur la redessine plus petite
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8],
}

function draw(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop) {
  const context = canvas.getContext('2d')!
  const size = side(image, crop)
  context.fillStyle = '#fff' // sous une image transparente, comme sur le serveur
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, crop.x - size / 2, crop.y - size / 2, size, size, 0, 0, canvas.width, canvas.height)
}

interface Props {
  user: Account
  onEdited: (changes: Partial<Account>) => void
}

/** Ajouter, recadrer ou retirer sa photo. La photo d'origine ne quitte pas l'appareil : seul le carré choisi est envoyé. */
export function PictureEditor({ user, onEdited }: Props) {
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, zoom: 1 })
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState<Error | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (image && canvas.current) draw(canvas.current, image, crop)
  }, [image, crop])
  useEffect(() => {
    if (image) frame.current?.focus()
  }, [image])

  const start = () => {
    setBusy(true)
    setDone('')
    setError(null)
  }
  const open = async (chosen: File) => {
    start()
    try {
      const read = await createImageBitmap(chosen) // tient compte du sens de la prise de vue
      setCrop(centered(read))
      setImage(read)
    } catch {
      setError(new ApiError({ code: 'picture_unreadable' }))
    }
    setBusy(false)
  }
  const change = (request: Promise<Picture>, text: string) => {
    start()
    request
      .then((picture) => {
        onEdited(picture)
        setImage(null)
        setDone(text)
      })
      .catch(setError)
      .finally(() => setBusy(false))
  }
  const save = () => {
    const square = document.createElement('canvas')
    square.width = square.height = SENT
    draw(square, image!, crop)
    const blob = new Promise<Blob>((resolve, reject) => square.toBlob(
      (made) => (made ? resolve(made) : reject(new ApiError({ code: 'picture_unreadable' }))), 'image/jpeg', 0.9))
    change(blob.then(api.changePicture), t('picture.saved'))
  }
  const move = (dx: number, dy: number) => setCrop((c) => moved(image!, c, dx, dy, CROP))
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation() // sinon la frappe va à la ligne de commande, et Échap quitte le profil
    if (e.key === 'Escape') setImage(null)
    const by = e.target === frame.current && ARROWS[e.key]
    if (!by) return
    e.preventDefault()
    move(...by)
  }

  return (
    <div>
      <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label={t('picture.title')}
        onChange={(e) => {
          const chosen = e.target.files?.[0]
          e.target.value = '' // pour pouvoir reprendre le même fichier
          if (chosen) void open(chosen)
        }} />
      {image ? (
        <div onKeyDown={onKeyDown}>
          <p className="dim">{t('picture.hint')}</p>
          <div className="crop" ref={frame} tabIndex={0} role="group" aria-label={t('picture.crop')}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { x: e.clientX, y: e.clientY }
            }}
            onPointerMove={(e) => {
              if (!drag.current) return
              move(e.clientX - drag.current.x, e.clientY - drag.current.y)
              drag.current = { x: e.clientX, y: e.clientY }
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}>
            <canvas ref={canvas} width={CROP * 2} height={CROP * 2} />
          </div>
          <label className="crop-zoom">
            {t('picture.zoom')}
            <input type="range" min={1} max={MAX_ZOOM} step={0.05} value={crop.zoom}
              onChange={(e) => setCrop(inside(image, { ...crop, zoom: Number(e.target.value) }))} />
          </label>
          <div className="picture-actions">
            <button className="page-action" disabled={busy} onClick={save}>{t('account.save')}</button>
            <button className="page-action" disabled={busy} onClick={() => setImage(null)}>{t('account.cancel')}</button>
          </div>
        </div>
      ) : (
        <div className="picture-actions">
          <button className="page-action" disabled={busy} onClick={() => file.current?.click()}>
            {t(user.picture ? 'picture.change' : 'picture.add')}
          </button>
          {user.own_picture && (
            <button className="page-action" disabled={busy}
              onClick={() => change(api.removePicture(), t('picture.removed'))}>
              {t('picture.remove')}
            </button>
          )}
        </div>
      )}
      {user.password === false && <p className="dim">{t('picture.google')}</p>}
      <p aria-live="polite">{done}</p>
      <p role="alert" className="page-error">{error && errorText(error)}</p>
    </div>
  )
}
