import { href } from '../routes'

export const chartOf = (symbol: string) => href({ module: 'markets', view: 'chart', asset: symbol })
export const EDIT = href({ module: 'markets', view: 'watchlist', asset: 'edit' })
