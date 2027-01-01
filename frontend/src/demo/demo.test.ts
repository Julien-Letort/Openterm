import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemo, effect, startingTrades, taxYear } from './backend'
import { DESIGN_DAY, isSession, lastSession, rank, sessions } from './calendar'
import { IDEAS, NEWS, RATES, SECURITIES, STRATEGIES } from './data'
import { currencyOf, type Event } from './ledger'
import file from './ledger.json'
import { correlation, covariance, falls, performance, portfolio } from './portfolio'
import { closes, rates } from './prices'
import { test } from './strategy'

const DESIGN = new Date('2026-12-31T20:00:00Z')
const demo = createDemo(DESIGN)
const round = (value: number | null, digits = 2) => Number(value!.toFixed(digits))
/** Tout ce que la démo peut répondre. */
const everything = async (d = demo) => ({
  ledger: await d.ledger(), rates: await d.rates(), markets: await d.markets(), holdings: await d.holdings(),
  accounts: await d.accounts(), performance: await d.performance('1Y'), risk: await d.risk('1Y'), trades: await d.trades(),
  strategies: await d.strategies(), tax: await d.tax(), importFile: await d.importFile(),
  history: await d.history('AAPL', '6M'), transactions: await d.transactions('nvda'),
})

describe('les chiffres de la maquette', () => {
  it('la monnaie d’affichage convertit la valeur au taux de chaque jour, pas les pourcentages', async () => {
    const [eur, usd] = [await demo.performance('1Y'), await demo.performance('1Y', { currency: 'USD' })]
    const rate = rates('USD').slice(-eur.days.length)
    expect(usd.value[0]).toBeCloseTo(eur.value[0] / rate[0], 1)
    expect(usd.value.at(-1)).toBeCloseTo((await demo.holdings()).value / (await demo.rates()).USD, 1)
    expect([usd.timeWeighted, usd.moneyWeighted, usd.portfolio]).toEqual([eur.timeWeighted, eur.moneyWeighted, eur.portfolio])
  })

  it('portefeuille', async () => {
    const p = await demo.holdings()
    expect(p).toMatchObject({
      value: 63_835.45, dayChange: 277.06, unrealised: 11_295.08, priceEffect: 10_924, currencyEffect: 371.08,
      realised: 1_840.2, dividends: 480, interest: 38.15, fees: -96.4, gain: 13_557.03, leftOut: ['ALNEO'],
    })
    expect(round(p.dayPct)).toBe(0.44)
    expect(p.positions.map((x) => [x.symbol, x.account, x.quantity, round(x.averageCost), x.value, x.unrealised])).toEqual([
      ['BTC', 'kraken', 0.12, 61_400, 11_123.67, 4_345.11], ['VUSA', 'isa', 110, 71.85, 11_066.54, 1_819.45],
      ['AAPL', 'ibkr', 40, 182.3, 8_326.96, 1_764.16], ['NVDA', 'ibkr', 60, 88.4, 7_883.41, 2_950.69],
      ['MC.PA', 'pea', 12, 702.1, 7_694.76, -730.44], ['ASML.AS', 'pea', 8, 612, 5_555.44, 659.44],
      ['TTE.PA', 'pea', 90, 51.4, 5_050.8, 424.8], ['ALNEO', 'pea', 250, 4, null, null],
      ['EUR', 'pea', 4_210, 1, 4_210, 0], ['USD', 'ibkr', 3_180, 1, 2_923.87, 61.87],
    ])
    expect(p.breakdown.type.map((s) => round(s.weight, 1))).toEqual([54.1, 17.4, 17.3, 11.2])
    expect((await demo.accounts()).map((a) => [a.id, a.value]))
      .toEqual([['pea', 22_511], ['ibkr', 19_134.24], ['kraken', 11_123.67], ['isa', 11_066.54]])
  })

  it('une position', async () => {
    expect((await demo.transactions('nvda')).map((t) => [t.day, t.kind, t.quantity, t.rate, t.amountEur])).toEqual([
      ['2026-07-02', 'dividend', null, 0.9211, 2.1], ['2026-05-14', 'sell', -30, 0.9167, 3_706.86],
      ['2026-02-09', 'buy', 40, 0.895, -3_361.62], ['2025-11-10', 'buy', 50, 0.9613, -4_037.46],
    ])
    expect((await demo.transactions('aapl')).filter((t) => t.rateMissing).map((t) => t.day)).toEqual(['2026-08-12'])
  })

  it('idées, ordres et chocs', async () => {
    const { open, closed, orders } = await demo.trades()
    const asml = open[0].effect!
    expect(asml).toMatchObject({ amount: 4_080, atStop: -300, atTarget: 660, cash: [4_210, 130], rank: 3 })
    expect([asml.weight, asml.shares].flat().map((v) => round(v, 1))).toEqual([8.7, 15.2, 54.1, 60.5])
    expect([round(asml.atStopPct), round(asml.ratio, 1)]).toEqual([-0.47, 2.2])
    expect(open.map((i) => i.sinceEntryPct && round(i.sinceEntryPct))).toEqual([null, 9.18, 61.65])
    expect(closed.map((i) => i.realised)).toEqual([1_240.5, null])
    expect(orders.map((o) => o.distancePct && round(o.distancePct, 1))).toEqual([6, 2, null, null])
    expect((await demo.risk('1Y')).shocks.map((s) => Math.round(s.change))).toEqual([-9_116, -5_562, -3_026])
  })
})

describe('les écrans sont d’accord entre eux', () => {
  it('ce qui est versé, gagné et retenu donne la valeur', async () => {
    const p = await demo.holdings()
    const unpriced = p.positions.filter((x) => x.value === null).reduce((sum, x) => sum + x.quantity * x.averageCost, 0)
    // Une dizaine de montants arrondis au centime.
    expect(Math.abs(p.paidIn + p.gain + p.taxWithheld - unpriced - p.value)).toBeLessThan(0.05)
  })

  it.each([undefined, ['pea'], ['ibkr'], ['kraken'], ['isa'], ['pea', 'isa']])('comptes %j', async (accounts) => {
    const [p, over] = [await demo.holdings({ accounts }), await demo.performance('1Y', { accounts })]
    expect(over.value.at(-1)).toBeCloseTo(p.value, 1)
    expect(over.value.at(-2)).toBeCloseTo(p.value - p.dayChange, 1)
    expect(over.paidIn.at(-1)).toBeCloseTo(p.paidIn, 2)
    for (const slices of Object.values(p.breakdown)) {
      expect(slices.reduce((sum, s) => sum + s.weight, 0)).toBeCloseTo(100, 6)
      expect(slices.reduce((sum, s) => sum + s.value, 0)).toBeCloseTo(p.value, 2)
    }
  })

  it('les courbes passent par chaque opération', () => {
    const days = sessions(DESIGN_DAY)
    for (const event of file.events) {
      const day = days.indexOf(event.when.slice(0, 10))
      const [main, cash] = ['main', 'main'].map((role, n) =>
        event.movements.find((m) => m.role === role && !!currencyOf(m.asset) === !!n))
      if (event.kind === 'buy' || event.kind === 'sell') {
        const { symbol } = file.instruments.find((i) => i.id === main!.asset)!
        if (closes(symbol)) expect(closes(symbol)![day], event.id).toBeCloseTo(-Number(cash!.quantity) / Number(main!.quantity), 6)
      }
      if (event.kind === 'exchange') {
        const quantity = (currency: string) => Number(event.movements.find((m) => m.asset === `cash:${currency}`)!.quantity)
        expect(Math.abs(-quantity('USD') * rates('USD')[day] - quantity('EUR')), event.id).toBeLessThan(0.0051)
      }
    }
    // Chaque cours fixé tombe un jour de séance.
    for (const { fixed } of [...Object.values(SECURITIES), ...Object.values(RATES)]) Object.keys(fixed).forEach(rank)
  })

  it('ordres, idées et graphiques reprennent le journal et le portefeuille', async () => {
    const [{ positions }, { open, orders }, { events }] = [await demo.holdings(), await demo.trades(), await demo.ledger()]
    for (const { event, quantity, price } of orders.flatMap((o) => o.fills).filter((f) => f.event)) {
      const [security, cash] = events.find((e) => e.id === event)!.movements.map((m) => Math.abs(Number(m.quantity)))
      expect([security, round(cash / security)]).toEqual([quantity, price])
    }
    for (const idea of open.filter((i) => i.status === 'in_progress')) {
      const held = positions.find((p) => p.symbol === idea.symbol)!
      expect([held.quantity, round(held.averageCost), held.account]).toEqual([idea.quantity, idea.entry, idea.account])
    }
    const { groups, watchlist } = await demo.markets()
    for (const row of [...groups.flatMap((g) => g.rows), ...watchlist]) {
      expect((await demo.history(row.symbol, '1M')).closes.at(-1)).toBe(row.price)
    }
    expect(watchlist.filter((w) => w.held).map((w) => w.symbol)).toEqual(['NVDA', 'AAPL', 'MC.PA', 'ASML.AS', 'TTE.PA'])
  })

  it('l’export compte les opérations du journal', async () => {
    const [{ files }, { events }] = [await demo.tax(), await demo.ledger()]
    expect(files).toEqual({ transactions: events.length, sales: 2, income: 31, accounts: 4 })
    for (const [file, lines] of Object.entries(files)) expect(demo.taxFile(file as keyof typeof files)).toHaveLength(lines)
    expect(demo.taxFile('sales')[0]).toMatchObject({ account: 'IBKR', security: 'NVDA', quantity: 30, price: 134.79, currency: 'USD', eur_rate: 0.9167 })
    expect(demo.taxFile('income').filter((l) => l.rate_source)).toMatchObject([{ security: 'AAPL', kind: 'dividend' }])
  })
})

describe('le fichier importé', () => {
  const all = { security: 'air', rate: 0.92, spin_off: null }
  const move = { account: 'ibkr', quantity: '-5', role: 'main' }
  const sale: Event = { id: 'sale', kind: 'sell', when: '2026-12-31', about: null, settles: null, sequence: 0,
    movements: [{ ...move, asset: 'msft' }, { ...move, asset: 'cash:USD', quantity: '2200' }] }

  it('distingue ce qui est nouveau, déjà là et à vérifier', () => {
    const { counts, lines } = demo.importFile()
    expect(counts).toEqual({ all: 14, new: 4, alreadyThere: 5, toCheck: 5, leftOut: 0 })
    expect(demo.importFile(all).counts).toEqual({ all: 14, new: 8, alreadyThere: 5, toCheck: 0, leftOut: 1 })
    // Les prix du fichier sont ceux des cours d'exemple, pour qu'un titre bien choisi se reconnaisse.
    for (const { symbol, price, day } of lines.filter((l) => l.price && l.kind === 'buy')) {
      const asset = { MSFT: 'msft', AMZN: 'amzn', XS0000000001: 'air' }[symbol!]!
      expect(Math.abs(price! / demo.book().price(asset, day)! - 1)).toBeLessThan(0.01)
    }
  })

  it('change le portefeuille de ce qu’il annonçait, sans rien inventer', async () => {
    const before = await demo.holdings()
    for (const settled of [{}, all, { security: 'xs0000000001', rate: null }]) {
      const after = createDemo(DESIGN, [], undefined, { imported: settled })
      const { positions, gain, taxWithheld, paidIn, value, leftOut } = await after.holdings({ accounts: ['ibkr'] })
      expect(positions.map(({ symbol, quantity }) => [symbol, quantity])).toEqual(demo.importFile(settled).after.map((p) => [p.symbol, p.quantity]))
      expect((await after.ledger()).events).toHaveLength((await demo.ledger()).events.length + demo.importFile(settled).counts.new)
      expect((await after.holdings()).paidIn).toBeCloseTo(before.paidIn + 5_300, 2)
      // Un titre sans prix manque à la valeur : ce qu'il a coûté manque au compte.
      if (leftOut.length) expect(leftOut).toEqual(['XS0000000001'])
      else expect(Math.abs(paidIn + gain + taxWithheld - value)).toBeLessThan(0.1)
    }
    expect((await createDemo(DESIGN, [], undefined, { imported: all }).transactions('msft'))[0]).toMatchObject({ kind: 'dividend', rate: 0.92, amountEur: 4.19 })
  })

  it('s’annule, sauf si une vente en dépend', () => {
    expect(createDemo(DESIGN, [], undefined, { imported: all }).importFile().canUndo).toBe(true)
    expect(createDemo(DESIGN, [sale], undefined, { imported: all }).importFile().canUndo).toBe(false)
  })

  it.each(['2027-01-04T16:00:00Z', '2027-08-15T16:00:00Z'])('garde ses lignes le %s', (now) => {
    expect(createDemo(new Date(now)).importFile().counts).toEqual(demo.importFile().counts)
  })
})

describe('le calendrier', () => {
  it.each([
    ['2026-12-31T15:31:00Z', '2026-12-30'], // 16 h 31 à Paris
    ['2026-12-31T15:32:00Z', '2026-12-31'],
    ['2027-01-01T20:00:00Z', '2026-12-31'],
    ['2027-01-03T20:00:00Z', '2026-12-31'],
    ['2027-07-01T14:32:00Z', '2027-07-01'], // heure d'été
    ['2027-07-01T14:31:00Z', '2027-06-30'],
  ])('%s : dernière séance %s', (now, expected) => {
    expect(lastSession(new Date(now))).toBe(expected)
  })

  it.each([['2026-11-30', 2025], ['2026-12-01', 2026], ['2027-01-04', 2026], ['2027-11-30', 2026]])(
    'au %s, on prépare la déclaration de %i', (today, year) => expect(taxYear(today)).toBe(year))

  it.each(['2026-12-31', '2027-01-04', '2027-03-31', '2028-02-29', '2028-08-13', '2031-12-26'])(
    'le %s, tout est récent et rien n’est à venir', async (today) => {
      const d = createDemo(new Date(`${today}T20:00:00Z`))
      const all = await everything(d)
      const { dayChange, value, gain } = all.holdings
      expect([value, dayChange, gain]).toEqual([63_835.45, 277.06, 13_557.03])
      const placed = all.trades.orders.flatMap((o) => o.placed ?? [])
      expect(placed.every((day) => Date.parse(today) - Date.parse(day) < 16 * 86_400_000)).toBe(true)
      const year = String(all.tax.year)
      const dates = JSON.stringify({ ...all, tax: null }).match(/\d{4}-\d\d-\d\d/g)!
      expect(dates.filter((day) => day > today || !isSession(day))).toEqual([])
      expect(all.tax.residence.map((r) => r.from)).toEqual([`${year}-01-01`, `${year}-07-01`])
      for (const e of all.ledger.events) expect(e.id.slice(0, 10)).toBe(e.when.slice(0, 10))
    })
})

describe('un serveur fictif, et rien d’autre', () => {
  const refused = vi.fn(() => {
    throw new Error('la démo a tenté une requête')
  })
  beforeEach(() => {
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) vi.stubGlobal(name, refused)
    vi.stubGlobal('localStorage', { getItem: refused, setItem: refused })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('répond sans réseau, sans hasard et sans rien garder', async () => {
    const random = vi.spyOn(Math, 'random')
    const [one, two] = [await everything(createDemo(DESIGN)), await everything(createDemo(DESIGN))]
    expect(one).toEqual(two)
    expect(random).not.toHaveBeenCalled()
    expect(refused).not.toHaveBeenCalled()
  })

  it('n’utilise aucun fichier du terminal, sauf le type des textes', () => {
    const files = import.meta.glob<string>(['./*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true })
    expect(Object.keys(files).length).toBeGreaterThan(5)
    for (const [name, source] of Object.entries(files)) {
      const imports = [...source.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1])
      expect(imports.filter((path) => !path.startsWith('./') && path !== '../i18n'), name).toEqual([])
      expect(source, name).not.toMatch(/import \{(?! type).*'\.\.\/i18n'|\bfetch\(|https?:/)
    }
  })

  it('dit que ce sont des exemples', () => {
    expect(demo.example).toBe(true)
    expect(demo.person.email).toMatch(/@example\.com$/)
    expect(NEWS.every((item) => item.about.length)).toBe(true)
  })
})

describe('les calculs', () => {
  it('statistiques', () => {
    expect(covariance([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(10 / 3, 10)
    expect(correlation([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 10)
    expect(falls([100, 120, 90, 130])).toEqual([0, 0, -25, 0])
  })

  /** Journal de test, sur les cours de la démo. Chaque ligne : jour, type, puis (actif, quantité). */
  const days = sessions(DESIGN_DAY)
  const book = (...lines: [string, string, ...[string, number][]][]) => ({
    accounts: [], instruments: file.instruments,
    events: lines.map(([day, kind, ...moves], i) => ({ id: `${i}`, kind, when: `${day}T10:00:00Z`, about: null, settles: null,
      sequence: 0, movements: moves.map(([asset, n]) => ({ account: 'a', asset, quantity: String(n), role: 'main' })) })),
  })

  it('un versement ne change pas la performance pondérée par le temps', () => {
    const index = '^STOXX50E'
    const once = book(['2026-01-20', 'deposit', ['cash:EUR', 738.5]], ['2026-01-20', 'buy', ['mc', 1], ['cash:EUR', -738.5]])
    const alone = performance(once, days, 'ALL', index)
    expect(alone.timeWeighted).toBeCloseTo((641.23 / 738.5 - 1) * 100, 8)
    expect(alone.moneyWeighted).toBeCloseTo(alone.timeWeighted, 8)
    // Doubler la position au cours du 8 juin : le même cours pour chacun, mais plus d'argent sur la fin.
    const twice = { ...once, events: [...once.events, ...book(
      ['2026-06-08', 'deposit', ['cash:EUR', 665.7]], ['2026-06-08', 'buy', ['mc', 1], ['cash:EUR', -665.7]]).events] }
    const both = performance(twice, days, 'ALL', index)
    expect(both.timeWeighted).toBeCloseTo(alone.timeWeighted, 2)
    expect(both.moneyWeighted).toBeGreaterThan(alone.moneyWeighted)
  })

  it('garder des dollars pendant que leur taux change donne un gain de change', () => {
    // 1 000 $ achetés à 0,9000, dont 400 $ revendus à 0,9167.
    const p = portfolio(book(['2026-03-03', 'deposit', ['cash:EUR', 900]], ['2026-03-03', 'exchange', ['cash:EUR', -900], ['cash:USD', 1000]],
      ['2026-05-14', 'exchange', ['cash:USD', -400], ['cash:EUR', 366.68]]), days)
    expect(p.realised).toBe(6.68)
    expect(p.positions.find((x) => x.symbol === 'USD')!.unrealised).toBe(round(600 / 1.0876 - 540))
  })

  it('un prix saisi compte depuis sa date, sans passer pour un gain ni pour un risque', async () => {
    const day = days[days.length - 30]
    const priced = createDemo(DESIGN, [], undefined, { prices: { alneo: { price: 4.2, day } } })
    const [before, now] = [await demo.holdings(), await priced.holdings()]
    expect([round(now.value - before.value), now.leftOut, now.dayChange]).toEqual([1_050, [], before.dayChange])
    expect(now.positions.find((p) => p.asset === 'alneo')).toMatchObject({ price: 4.2, value: 1_050, dayPct: null, entered: { day } })
    expect(demo.priced('alneo', { price: 4.2, day }).value).toBe(now.value)
    const [old, next] = [await demo.performance('1Y'), await priced.performance('1Y')]
    expect(next.value.slice(-31, -29).map((v, i) => round(v - old.value.at(i - 31)!))).toEqual([0, 1_050])
    // Un jour comme un autre, à la dilution près.
    expect(Math.abs(next.timeWeighted - old.timeWeighted)).toBeLessThan(0.2)
    expect(await priced.risk('1Y')).toEqual(await demo.risk('1Y'))
  })

  it('un compte ajouté est vide, et rejoint les points à vérifier', async () => {
    const mine = { id: 'mine', name: 'Le mien', broker: null, type: 'isa', country: 'GB', currency: 'GBP' }
    const more = createDemo(DESIGN, [], undefined, { accounts: [mine] })
    expect((await more.accounts()).at(-1)).toMatchObject({ id: 'mine', value: 0 })
    expect((await more.holdings()).value).toBe((await demo.holdings()).value)
    for (const values of Object.values(await more.performance('1Y', { accounts: ['mine'] }))) {
      for (const value of [values].flat()) if (typeof value === 'number') expect(value).not.toBeNaN()
    }
    const { points } = await more.tax()
    expect(points.filter((p) => p.accounts.includes('mine')).map((p) => [p.id, p.done])).toEqual([['foreign_accounts', false], ['isa', false]])
  })

  it('un prix saisi se divise avec le titre', async () => {
    const split = { id: 's', kind: 'split', when: `${days.at(-2)}T12:00:00Z`, about: null, settles: null, sequence: 0, split: { new: 2, old: 1 },
      movements: [{ account: 'pea', asset: 'alneo', quantity: '250', role: 'main' }] }
    const value = async (day: string) =>
      (await createDemo(DESIGN, [split], undefined, { prices: { alneo: { price: 4, day } } }).holdings()).positions.find((p) => p.asset === 'alneo')!.value
    expect([await value(days.at(-5)!), await value(days.at(-1)!)]).toEqual([1_000, 2_000])
  })

  it('une idée suit son ordre : passé, exécuté, annulé', async () => {
    const now = new Date(`${DESIGN_DAY}T20:00:00Z`)
    const base = startingTrades(now)
    const order = { ...base.orders[0], id: 'o', idea: 'asml', symbol: 'ASML.AS' as const, side: 'buy' as const, quantity: 6, limit: 680 }
    const asml = async (change: Partial<typeof order>) => {
      const { open, closed } = await createDemo(now, [], { ...base, orders: [{ ...order, ...change }, ...base.orders] }).trades()
      const { status, order: found, effect: left, sinceEntryPct } = [...open, ...closed].find((i) => i.id === 'asml')!
      return [status, found?.id, !!left, sinceEntryPct && round(sinceEntryPct)]
    }
    const fills = [{ day: DESIGN_DAY, quantity: 6, price: 690, event: null }]
    expect(await asml({})).toEqual(['waiting', 'o', true, null])
    expect(await asml({ status: 'filled', fills })).toEqual(['in_progress', 'o', false, round((694.43 / 690 - 1) * 100)])
    expect(await asml({ status: 'cancelled' })).toEqual(['waiting', undefined, true, null])
  })

  it('une vente a l’effet inverse d’un achat', async () => {
    const now = await demo.holdings()
    const sale = effect(now, { ...IDEAS[0], side: 'sell', stop: 700, target: 600, quantity: 8 })
    expect(sale).toMatchObject({ atStop: -160, atTarget: 640, cash: [4_210, 9_650] })
    expect(sale.weight[1]).toBeCloseTo(0, 10)
  })

  it('la stratégie : comparée à la détention, frais compris', () => {
    const own = { ...STRATEGIES[0], symbol: 'MC.PA' as const, average: 200, fee: 5, years: 5 as const }
    const free = test({ ...own, fee: 0 }, days)
    const paid = test(own, days)
    expect(paid.strategy).toMatchObject({ orders: free.strategy.orders, fees: free.strategy.orders * 5 })
    expect(paid.strategy.pct).toBeLessThan(free.strategy.pct)
    expect(paid.holding).toMatchObject({ orders: 1, investedPct: 100, fees: 5 })
    // Une moyenne d'un seul jour n'est jamais dépassée : aucun ordre.
    expect(test({ ...own, average: 1 }, days).strategy).toEqual({ pct: 0, worstFall: 0, investedPct: 0, orders: 0, fees: 0 })
  })

  it('deux moyennes, et un achat chaque mois', () => {
    const [, cross, monthly] = STRATEGIES
    // Une moyenne courte d'un jour est le cours : les deux règles se confondent.
    expect(test({ ...cross, short: 1 }, days)).toEqual(test({ ...cross, rule: 'above_average' }, days))
    const year = test({ ...monthly, years: 1 }, days)
    expect(year.strategy).toMatchObject({ orders: 13, fees: 65 })
    expect(year.strategy.investedPct).toBeGreaterThan(40)
    expect(year.strategy.investedPct).toBeLessThan(70)
    expect(year.lines.strategy).toHaveLength(year.days.length)
  })
})
