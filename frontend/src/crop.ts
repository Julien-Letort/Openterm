/** Recadrage d'une photo en carré. Le centre du carré est en pixels de la photo ; zoom 1 : le plus grand carré possible. */
export interface Crop {
  x: number
  y: number
  zoom: number
}

interface Size {
  width: number
  height: number
}

export const MAX_ZOOM = 5

/** Côté du carré, en pixels de la photo. */
export const side = (image: Size, crop: Crop) => Math.min(image.width, image.height) / crop.zoom

export const centered = (image: Size): Crop => ({ x: image.width / 2, y: image.height / 2, zoom: 1 })

/** Ramène le carré dans la photo. */
export function inside(image: Size, crop: Crop): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom))
  const half = side(image, { ...crop, zoom }) / 2
  const within = (value: number, size: number) => Math.min(size - half, Math.max(half, value))
  return { x: within(crop.x, image.width), y: within(crop.y, image.height), zoom }
}

/** Déplace la photo de (dx, dy) dans un cadre de `box` pixels : le carré va donc dans l'autre sens. */
export function moved(image: Size, crop: Crop, dx: number, dy: number, box: number): Crop {
  const scale = side(image, crop) / box
  return inside(image, { ...crop, x: crop.x - dx * scale, y: crop.y - dy * scale })
}
