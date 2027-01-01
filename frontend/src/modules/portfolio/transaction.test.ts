import { expect, it } from 'vitest'
import { createDemo } from '../../demo/backend'
import type { Event } from '../../demo/ledger'
import { setLang } from '../../i18n'
import { accountFor, KINDS, review, type Draft, type Entry } from './transaction'
import { proposed, typed } from './values'

const NOW = new Date('2026-12-31T18:00:00Z')
const book = createDemo(NOW).book()
const draft = (change: Partial<Draft>): Draft => ({ kind: 'buy', account: 'pea', asset: 'tte', currency: 'EUR', day: '2026-12-30',
  quantity: 10, price: 55.8, fees: 1.99, amount: null, tax: null,
  to: '', received: null, each: 1, value: null, ...change })
const event = (entry: Entry, n = 0): Event => ({ ...entry, id: `${entry.when.slice(0, 10)}-added-${n}`, settles: null, sequence: 0 })
const add = (...changes: Partial<Draft>[]) => {
  const events: Event[] = []
  for (const change of changes) {
    events.push(event(review(draft(change), createDemo(NOW, events).book()).result!.entry, events.length))
  }
  return createDemo(NOW, events)
}

it('un achat donne les chiffres de la maquette', () => {
  const { result } = review(draft({}), book)
  expect(result).toMatchObject({ total: -559.99, changes: [
    { account: 'pea', asset: 'tte', before: 90, after: 100 }, { account: 'pea', asset: 'cash:EUR', before: 4_210, after: 3_650.01 }] })
  expect(result!.entry.movements).toEqual([
    { account: 'pea', asset: 'tte', quantity: '10', role: 'main' }, { account: 'pea', asset: 'cash:EUR', quantity: '-558.00', role: 'main' },
    { account: 'pea', asset: 'cash:EUR', quantity: '-1.99', role: 'fee' }])
})

it('un dividende aussi : l’impôt retenu est à part', () => {
  const { result } = review(draft({ kind: 'dividend', account: 'ibkr', asset: 'aapl', day: '2026-08-12', amount: 10.4, tax: 1.56 }), book)
  expect(result).toMatchObject({ total: 8.84, totalEur: 8.14, grossEur: 9.57, changes: [{ asset: 'cash:USD' }] })
  expect(result!.entry).toMatchObject({ about: 'aapl' })
})

it.each<[string, Partial<Draft>, object]>([
  ['plus que l’on ne détient', { kind: 'sell', account: 'ibkr', asset: 'nvda', quantity: 75 }, { quantity: { code: 'held', n: 60 } }],
  ['titre vendu plus tard', { kind: 'sell', account: 'ibkr', asset: 'nvda', day: '2026-03-02', quantity: 75 }, { quantity: { code: 'held_later', n: 60 } }],
  ['pas encore acheté', { kind: 'sell', account: 'ibkr', asset: 'nvda', day: '2025-10-01', quantity: 1 }, { quantity: { code: 'held', n: 0 } }],
  ['trop cher', { quantity: 100 }, { quantity: { code: 'cash', n: 4_210 } }],
  ['pas de dollars sur ce compte', { asset: 'nvda', quantity: 1, price: 100 }, { quantity: { code: 'cash', n: 0 } }],
  ['retrait trop grand', { kind: 'withdrawal', amount: 5_000 }, { amount: { code: 'cash', n: 4_210 } }],
  ['dates', { day: '2027-01-01' }, { day: { code: 'date' } }],
  ['champs vides', { asset: '', day: '', quantity: null, price: null }, { asset: { code: 'required' }, day: { code: 'required' },
    quantity: { code: 'required' }, price: { code: 'required' } }],
  ['textes illisibles', { quantity: NaN, price: -1, fees: NaN }, { quantity: { code: 'number' }, price: { code: 'number' }, fees: { code: 'number_or_zero' } }],
  ['trop petit pour compter', { quantity: 0.00001, price: 1 }, { quantity: { code: 'number' } }],
  ['virement trop grand', { kind: 'transfer', to: 'isa', amount: 5_000 }, { amount: { code: 'cash', n: 4_210 } }],
  ['change sans montant reçu', { kind: 'exchange', to: 'USD', amount: 10 }, { received: { code: 'required' } }],
  ['division par le même nombre', { kind: 'split', asset: 'alneo', received: 1 }, { received: { code: 'split' } }],
  ['division de rien', { kind: 'split', asset: 'alneo', received: 2, day: '2025-01-15' }, { day: { code: 'held', n: 0 } }],
  ['échange de trop', { kind: 'swap', account: 'kraken', asset: 'btc', to: 'eth', quantity: 0.2, received: 1, value: 10 }, { quantity: { code: 'held', n: 0.12 } }],
  ['impôt supérieur au dividende', { kind: 'dividend', amount: 5, tax: 6 }, { tax: { code: 'tax' } }],
])('refuse : %s', (_, change, errors) => {
  const found = review(draft(change), book)
  expect(found.errors).toEqual(errors)
  expect(found.result).toBeNull()
})

it('les écrans suivent une opération ajoutée', async () => {
  const before = await createDemo(NOW).holdings()
  const demo = add({})
  const after = await demo.holdings()
  const tte = after.positions.find((p) => p.asset === 'tte')!
  expect(tte.quantity).toBe(100)
  expect(after.fees).toBeCloseTo(before.fees - 1.99, 2)
  expect(after.value).toBeCloseTo(before.value - 559.99 + 561.2, 2)
  expect((await demo.transactions('tte'))[0]).toMatchObject({ kind: 'buy', quantity: 10, price: 55.8 })
  expect((await demo.importFile()).counts).toEqual((await createDemo(NOW).importFile()).counts)
})

it('chaque type d’opération, même un dimanche, laisse des chiffres lisibles', async () => {
  const sunday = { day: '2026-12-27', amount: 100, quantity: 1, price: 10 }
  const own: Partial<Record<(typeof KINDS)[number], Partial<Draft>>> = {
    transfer: { to: 'isa' }, exchange: { to: 'USD', received: 108 }, split: { asset: 'alneo', received: 10 },
    swap: { account: 'kraken', asset: 'btc', to: 'eth', quantity: 0.02, received: 0.559, value: 1_854 },
  }
  for (const kind of KINDS) {
    const demo = add({ kind, ...sunday, ...own[kind] })
    const all = [await demo.holdings(), await demo.performance('ALL'), await demo.risk('1Y'), await demo.transactions('tte')]
    expect(JSON.stringify(all), kind).not.toMatch(/null,null,null|NaN/)
    expect(Number.isFinite((await demo.performance('ALL')).timeWeighted), kind).toBe(true)
  }
  const deposit = await add({ kind: 'deposit', ...sunday }).performance('1Y')
  const usual = await createDemo(NOW).performance('1Y')
  expect(deposit.paidIn.at(-1)).toBeCloseTo(usual.paidIn.at(-1)! + 100, 2)
  // Un versement n'est pas un gain.
  expect(deposit.timeWeighted).toBeCloseTo(usual.timeWeighted, 1)
})

it('un virement ne change le versé que des comptes affichés seuls', async () => {
  const demo = add({ kind: 'transfer', to: 'ibkr', amount: 1_000 })
  const before = createDemo(NOW)
  expect((await demo.holdings()).value).toBeCloseTo((await before.holdings()).value, 2)
  for (const [account, change] of [[undefined, 0], ['pea', -1_000], ['ibkr', 1_000]] as const) {
    const shown = { accounts: account && [account] }
    const [a, b] = [await demo.holdings(shown), await before.holdings(shown)]
    expect(a.paidIn - b.paidIn).toBeCloseTo(change, 2)
    expect(a.gain).toBeCloseTo(b.gain, 2)
  }
})

it('un change à un moins bon taux que celui du jour est une perte', async () => {
  const change = { kind: 'exchange', account: 'ibkr', currency: 'USD', amount: 1_000, to: 'EUR', received: 900 } as const
  expect(review(draft(change), book).result).toMatchObject({ changes: [
    { asset: 'cash:USD', before: 3_180, after: 2_180 }, { asset: 'cash:EUR' }] })
  const [after, before] = [await add(change).holdings(), await createDemo(NOW).holdings()]
  expect(after.value).toBeLessThan(before.value - 10)
  // Ce que l'on a gagné reste ce que l'on a, moins ce que l'on a versé.
  expect(after.gain - before.gain).toBeCloseTo(after.value - before.value, 1)
})

const ALNEO = { kind: 'split', asset: 'alneo', received: 10, each: 1, day: '2026-12-15' } as const

it('une division garde le coût total et suit un achat ajouté après elle', async () => {
  expect(review(draft(ALNEO), book).result).toMatchObject({ entry: { split: { new: 10, old: 1 } }, changes: [{ before: 250, after: 2_500 }] })
  const of = async (demo: ReturnType<typeof createDemo>) => (await demo.holdings()).positions.find((p) => p.asset === 'alneo')!
  const [before, after] = [await of(createDemo(NOW)), await of(add(ALNEO))]
  expect(after.averageCost * after.quantity).toBeCloseTo(before.averageCost * before.quantity, 6)
  const older = { asset: 'alneo', quantity: 10, price: 1, fees: null, day: '2026-12-10' } as const
  const both = add(ALNEO, older)
  expect((await of(both)).quantity).toBe(2_600)
  // Un titre d'avant la division en vaut dix : les 260 d'alors sont les 2 600 d'aujourd'hui.
  expect(both.book().held('pea', 'alneo', '2026-12-10')).toEqual({ then: 260, least: 260, factor: 10 })
  expect(review(draft({ ...older, kind: 'sell', quantity: 60 }), both.book()).result!.changes[0]).toMatchObject({ before: 2_600, after: 2_000 })
  expect((await both.transactions('alneo')).find((tx) => tx.kind === 'split')).toMatchObject({ quantity: 2_340, amount: null, price: null })
})

it('un échange de cryptos vend l’un et achète l’autre à la valeur saisie', async () => {
  const swap = { kind: 'swap', account: 'kraken', asset: 'btc', to: 'eth', quantity: 0.02, received: 0.559, value: 1_854.03 } as const
  expect(review(draft(swap), book).result).toMatchObject({ changes: [
    { asset: 'btc', before: 0.12, after: 0.1 }, { asset: 'eth', before: 0, after: 0.559 }] })
  const demo = add(swap)
  const [after, before] = [await demo.holdings(), await createDemo(NOW).holdings()]
  const [btc, old] = [after, before].map((p) => p.positions.find((x) => x.asset === 'btc')!)
  expect(btc.averageCost).toBeCloseTo(old.averageCost, 6)
  expect(after.results.find((r) => r.asset === 'btc')!.realised).toBeGreaterThan(0)
  expect(after.gain - before.gain).toBeCloseTo(after.value - before.value, 1)
  expect((await demo.transactions('eth'))[0]).toMatchObject({ kind: 'swap', quantity: 0.559, amountEur: -1_854.03 })
  expect((await demo.transactions('btc'))[0]).toMatchObject({ quantity: -0.02, amountEur: 1_854.03 })
})

it('achète un titre nouveau', async () => {
  const portfolio = await add({ account: 'ibkr', asset: 'msft', quantity: 2, price: 440, fees: null }).holdings()
  expect(portfolio.positions.find((p) => p.asset === 'msft')).toMatchObject({ symbol: 'MSFT', quantity: 2, country: 'US', account: 'ibkr' })
})

it('un compte vidé ne donne aucun chiffre impossible', async () => {
  const sold = { kind: 'sell', account: 'kraken', asset: 'btc', quantity: 0.12, price: 100_000, fees: null, day: '2026-12-29' } as const
  const demo = add(sold, { kind: 'withdrawal', account: 'kraken', currency: 'USD', amount: 12_000, day: '2026-12-29' })
  const shown = { accounts: ['kraken'] }
  const [portfolio, performance, risk] = [await demo.holdings(shown), await demo.performance('1Y', shown), await demo.risk('1Y', shown)]
  expect(portfolio).toMatchObject({ value: 0, dayPct: 0, positions: [] })
  for (const values of Object.values(performance).flat()) if (typeof values === 'number') expect(Number.isFinite(values)).toBe(true)
  for (const value of [risk.volatility, risk.worstFall, risk.beta, ...risk.shocks.map((s) => s.changePct)]) expect(Number.isFinite(value)).toBe(true)
})

it('propose le compte qui détient le titre, ou qui peut le payer', () => {
  expect(accountFor(book, 'sell', 'nvda', null)).toBe('ibkr')
  expect(accountFor(book, 'buy', 'btc', 'pea')).toBe('kraken')
  expect(accountFor(book, 'buy', 'msft', null)).toBe('ibkr')
  expect(accountFor(book, 'deposit', '', 'isa')).toBe('isa')
})

it('lit les nombres comme on les écrit dans chaque langue', () => {
  const read = (lang: 'fr' | 'en' | 'es', ...texts: string[]) => { setLang(lang); return texts.map(typed) }
  expect(read('fr', '1 234,5', '1.5', '1,234', '0,12', '')).toEqual([1234.5, 1.5, 1.234, 0.12, null])
  expect(read('en', '1,234.5', '1,234', '1,5', '.5')).toEqual([1234.5, 1234, 1.5, 0.5])
  expect(read('es', '1.234,5', '1.234', '0.123', '1.5')).toEqual([1234.5, 1234, 0.123, 1.5])
  expect(read('en', '-5', 'abc', '1e5', '.')).toEqual([NaN, NaN, NaN, NaN])
  for (const lang of ['fr', 'en', 'es'] as const) {
    setLang(lang)
    for (const value of [55.8, 100_817.54, 1.2345]) expect(typed(proposed(value))).toBe(value)
  }
})
