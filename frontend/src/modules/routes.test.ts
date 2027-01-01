import { expect, it } from 'vitest'
import { command, href, MODULE_IDS, route, viewsOf } from './routes'

it('chaque vue a une adresse, qui y ramène', () => {
  for (const module of MODULE_IDS) {
    for (const view of viewsOf(module)) expect(route(href({ module, view }).slice(1))).toEqual({ module, view })
  }
})

it.each([
  ['', 'markets', 'overview'], ['inconnu', 'markets', 'overview'], ['portfolio/inconnu', 'portfolio', 'holdings'],
  ['tax/pnl', 'tax', 'summary'], ['constructor', 'markets', 'overview'],
])('adresse « %s » : %s, %s', (hash, module, view) => expect(route(hash)).toEqual({ module, view }))

it('un titre a son adresse, même si son identifiant contient un signe réservé', () => {
  for (const asset of ['nvda', 'MC.PA', 'a/b %']) {
    const address = href({ module: 'portfolio', view: 'holdings', asset })
    expect(route(address.slice(1))).toEqual({ module: 'portfolio', view: 'holdings', asset })
  }
  expect(route('portfolio/holdings/%')).toEqual({ module: 'portfolio', view: 'holdings', asset: '%' })
  expect(route('portfolio/pnl/nvda')).toEqual({ module: 'portfolio', view: 'pnl' })
})

const ACCOUNTS = [{ id: 'pea', name: 'PEA' }, { id: 'kraken', name: 'Kraken' }]
it.each([
  ['port', '#portfolio', undefined], [' PORT  pnl ', '#portfolio/pnl', undefined], ['P&L', '#portfolio/pnl', undefined],
  ['riesgo', '#portfolio/risk', undefined], ['impôts', '#tax', undefined], ['ORD', '#trades/orders', undefined],
  ['port kraken', '#portfolio', 'kraken'],
  ['port pnl ytd', '#portfolio/pnl', undefined], ['risk 3y', '#portfolio/risk', undefined],
])('commande « %s » : %s', (input, address, account) => {
  const found = command(input, ACCOUNTS)!
  expect([href(found.route), found.account]).toEqual([address, account])
})

it('une commande choisit aussi la période, si la vue la propose', () => {
  expect(command('risk 3y', ACCOUNTS)!.period).toBe('3Y')
  expect(command('port pnl ytd', ACCOUNTS)!.period).toBe('YTD')
})

it('un symbole, seul ou avec GP et une période, ouvre son graphique', () => {
  const known = [{ asset: 'mc', symbol: 'MC.PA' }]
  expect(command('mc.pa', [], [], known)).toEqual({ route: { module: 'markets', view: 'chart', asset: 'MC.PA' }, period: undefined })
  expect(command('MC.PA gp 6m', [], [], known)?.period).toBe('6M')
  expect(command('mc.pa 5Y', [], [], known)?.period).toBe('5Y')
  expect(['MC.PA GP 9M', 'MC.PA DES', 'XYZ', 'GP'].map((input) => command(input, [], [], known))).toEqual([null, null, null, null])
  expect(route('markets/chart/%5EGSPC')).toEqual({ module: 'markets', view: 'chart', asset: '^GSPC' })
  expect(href({ module: 'markets', view: 'chart', asset: '^GSPC' })).toBe('#markets/chart/%5EGSPC')
  expect(route('markets/news/x')).toEqual({ module: 'markets', view: 'news' })
})

it('un prix à saisir et un compte à ajouter ont leur adresse', () => {
  expect(route('portfolio/price/alneo')).toEqual({ module: 'portfolio', view: 'holdings', price: 'alneo' })
  expect(href(route('portfolio/price/alneo'))).toBe('#portfolio/price/alneo')
  expect(href(route('portfolio/account'))).toBe('#portfolio/account')
  expect(['account', 'import', 'import/check', 'import/lines'].map((s) => href(route(`portfolio/${s}`)))).toEqual(
    ['#portfolio/account', '#portfolio/import', '#portfolio/import/check', '#portfolio/import/lines'])
  expect(href(command('imp', ACCOUNTS)!.route)).toBe('#portfolio/import')
  expect(route('portfolio/import/x')).toEqual(route('portfolio'))
  expect(route('portfolio/price')).toEqual(route('portfolio'))
})

it('une opération à ajouter a son adresse et sa commande', () => {
  const known = [{ asset: 'mc', symbol: 'MC.PA' }]
  const asked = (input: string) => { const found = command(input, ACCOUNTS, [], known); return found && href(found.route) }
  expect(['add', 'ADD VENTE', 'add dividend mc.pa', 'add mc.pa', 'add deposit'].map(asked)).toEqual([
    '#portfolio/add/buy', '#portfolio/add/sell', '#portfolio/add/dividend/mc', '#portfolio/add/buy/mc', '#portfolio/add/deposit'])
  expect(['add xyz', 'add sell xyz', 'add deposit mc.pa', 'add sell mc.pa 3', 'add constructor'].map(asked)).toEqual(Array(5).fill(null))
  expect(['add split mc.pa', 'add virement', 'add change', 'add swap'].map(asked)).toEqual([
    '#portfolio/add/split/mc', '#portfolio/add/transfer', '#portfolio/add/exchange', '#portfolio/add/swap'])
  expect(route('portfolio/add/sell/mc').add).toEqual({ kind: 'sell', asset: 'mc' })
  expect(route('portfolio/add/inconnu').add).toEqual({ kind: 'buy' })
})

it('« PORT » et un symbole ouvre un titre détenu ; un compte du même nom passe avant', () => {
  const held = [{ asset: 'mc', symbol: 'MC.PA' }, { asset: 'pea', symbol: 'PEA' }]
  expect(href(command('port mc.pa', ACCOUNTS, held)!.route)).toBe('#portfolio/holdings/mc')
  expect(command('port pea', ACCOUNTS, held)).toMatchObject({ account: 'pea' })
  expect(command('port nvda', ACCOUNTS, held)).toBeNull()
})

it.each(['AAPL', 'PORT XYZ', 'RISK YTD', 'TAX 1Y', 'constructor', ''])('commande inconnue « %s »', (input) => {
  expect(command(input, ACCOUNTS)).toBeNull()
})
