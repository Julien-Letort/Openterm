import { expect, it } from 'vitest'
import { csv } from './csv'

it('une virgule ou un guillemet ne coupe pas une cellule', () => {
  expect(csv(['Titre', 'Prix'], [['Ventes, « x »', 1.5], ['a "b"', null]]))
    .toBe('\uFEFFTitre,Prix\r\n"Ventes, « x »",1.5\r\n"a ""b""",\r\n')
})
