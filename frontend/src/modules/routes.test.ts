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

const ACCOUNTS = [{ id: 'pea', name: 'PEA' }, { id: 'kraken', name: 'Kraken' }]
it.each([
  ['port', '#portfolio', undefined], [' PORT  pnl ', '#portfolio/pnl', undefined], ['P&L', '#portfolio/pnl', undefined],
  ['riesgo', '#portfolio/risk', undefined], ['impôts', '#tax', undefined], ['ORD', '#trades/orders', undefined],
  ['port kraken', '#portfolio', 'kraken'],
])('commande « %s » : %s', (input, address, account) => {
  const found = command(input, ACCOUNTS)!
  expect([href(found.route), found.account]).toEqual([address, account])
})

it.each(['AAPL', 'PORT XYZ', 'constructor', ''])('commande inconnue « %s »', (input) => {
  expect(command(input, ACCOUNTS)).toBeNull()
})
