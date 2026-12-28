import { describe, expect, it } from 'vitest'
import { PRESETS, mergeLayouts, toAccount, withSaved, type LayoutState } from './layout'
import { mergeWatchlists, openingValue } from './preferences'

const START = ['AAPL', 'MSFT']
const open = (account: string[] | null, device: string[], inAccount: boolean) =>
  openingValue(account, device, inAccount, START, (a, d) => mergeWatchlists(a, d, START))

describe('liste montrée à l\'ouverture', () => {
  it('importe celle de l\'appareil dans un compte vide', () => {
    expect(open(null, ['MC.PA'], false)).toEqual(['MC.PA'])
  })
  it('ne donne pas à un compte vide la liste d\'un autre compte', () => {
    expect(open(null, ['MC.PA'], true)).toEqual(START)
  })
  it('suit le compte, même vide ou après un retrait ailleurs', () => {
    expect(open(['NVDA'], ['NVDA', 'MC.PA'], true)).toEqual(['NVDA'])
    expect(open([], ['MC.PA'], true)).toEqual([])
  })
  it('ajoute au compte ce que l\'appareil a en plus, sans les titres de départ', () => {
    expect(open(['NVDA'], ['AAPL', 'MSFT', 'MC.PA'], false)).toEqual(['NVDA', 'MC.PA'])
    expect(open([], START, false)).toEqual([])
  })
})

describe('dispositions du compte', () => {
  const state: LayoutState = { name: 'SOIR', items: PRESETS.LECTURE, saved: { SOIR: PRESETS.LECTURE, 2: PRESETS.STANDARD }, locked: true }

  it('font l\'aller-retour sans changement', () => {
    expect(withSaved(state, toAccount(state.saved))).toEqual(state)
  })
  it('laissent les panneaux affichés, et ignorent celles que l\'application ne connaît pas', () => {
    const next = withSaved(state, [{ name: 'X', items: [{ i: 'FUTUR', x: 0, y: 0, w: 1, h: 1 }] }])
    expect(next).toEqual({ ...state, saved: {}, name: 'STANDARD' })
  })
  it('gardent la version du compte quand le nom existe déjà', () => {
    const account = [{ name: 'SOIR', items: PRESETS.STANDARD }]
    const merged = mergeLayouts(account, toAccount(state.saved))
    expect(merged.map((l) => l.name)).toEqual(['2', 'SOIR'])
    expect(merged[1].items).toBe(PRESETS.STANDARD)
  })
})
