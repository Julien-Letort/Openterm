import type { Portfolio } from './types'

export interface Gain {
  asset: string
  symbol: string
  name: string
  kind: 'security' | 'cash' | 'exchange' | 'interest' | 'fees'
  price: number
  currency: number
  realised: number
  dividends: number
  total: number
}

const cents = (value: number) => Math.round(value * 100) / 100

/** Gains par titre, tous comptes réunis, du plus grand au plus petit, puis le reste. Leur somme est `gain`. */
export function gains({ positions, results, realised, interest, fees }: Portfolio): Gain[] {
  const rows = new Map<string, Gain>()
  const row = (asset: string, symbol: string, name: string, kind: Gain['kind']) => {
    const found = rows.get(asset) ?? { asset, symbol, name, kind, price: 0, currency: 0, realised: 0, dividends: 0, total: 0 }
    rows.set(asset, found)
    return found
  }
  for (const p of positions) {
    const r = row(p.asset, p.symbol, p.name, p.type === 'cash' ? 'cash' : 'security')
    r.price += p.priceEffect ?? 0
    r.currency += p.currencyEffect ?? 0
  }
  for (const { asset, realised: sold, dividends } of results) {
    const r = row(asset, asset.toUpperCase(), '', 'security')
    r.realised += sold
    r.dividends += dividends
  }
  // Devises revendues ou dépensées : un gain réalisé qui ne vient d'aucun titre.
  row('exchange', '', '', 'exchange').realised = cents(realised - results.reduce((sum, r) => sum + r.realised, 0))
  const all = [...rows.values()].map((r) => ({ ...r, total: cents(r.price + r.currency + r.realised + r.dividends) }))
  const other = (kind: 'interest' | 'fees', total: number): Gain =>
    ({ asset: kind, symbol: '', name: '', kind, price: 0, currency: 0, realised: 0, dividends: 0, total })
  const place = (r: Gain) => ['security', 'cash', 'exchange'].indexOf(r.kind)
  return [
    ...all.filter((r) => r.price || r.currency || r.realised || r.dividends)
      .sort((a, b) => place(a) - place(b) || b.total - a.total),
    ...(interest ? [other('interest', interest)] : []), ...(fees ? [other('fees', fees)] : []),
  ]
}
