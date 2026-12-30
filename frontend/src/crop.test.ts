import { describe, expect, it } from 'vitest'
import { centered, inside, moved, side } from './crop'

const PHOTO = { width: 400, height: 200 }

describe('recadrage de la photo', () => {
  it('commence par le plus grand carré, au milieu', () => {
    expect(centered(PHOTO)).toEqual({ x: 200, y: 100, zoom: 1 })
    expect(side(PHOTO, centered(PHOTO))).toBe(200)
  })
  it('suit le doigt, à l\'échelle du cadre', () => {
    expect(moved(PHOTO, centered(PHOTO), 50, 0, 100)).toEqual({ x: 100, y: 100, zoom: 1 })
    expect(moved(PHOTO, { x: 200, y: 100, zoom: 2 }, 10, -10, 100)).toEqual({ x: 190, y: 110, zoom: 2 })
  })
  it('ne sort jamais de la photo', () => {
    expect(moved(PHOTO, centered(PHOTO), 9999, 9999, 100)).toEqual({ x: 100, y: 100, zoom: 1 })
    expect(moved(PHOTO, centered(PHOTO), -9999, 0, 100)).toEqual({ x: 300, y: 100, zoom: 1 })
    // Au bord avec un zoom, puis zoom arrière : le carré grandit et doit revenir.
    expect(inside(PHOTO, { x: 390, y: 10, zoom: 1 })).toEqual({ x: 300, y: 100, zoom: 1 })
    expect(inside(PHOTO, { x: 200, y: 100, zoom: 50 }).zoom).toBe(5)
  })
})
