import { t } from '../../i18n'
import { num, price } from '../../format'
import { quantity } from '../portfolio/values'
import { href } from '../routes'
import type { Order } from './trading'

/** « asml », « closed », « new », « new-NVDA », « edit-asml ». */
export const ideaLink = (asset?: string) => href({ module: 'trades', view: 'ideas', asset })
/** « vusa », « new », « new-asml » depuis une idée, « fill-vusa ». */
export const orderLink = (asset?: string) => href({ module: 'trades', view: 'orders', asset })

export const sideName = (side: Order['side']) => t(`transaction.${side}`)
/** « Achat 10 à 82,50 GBP ». */
export const orderText = ({ side, quantity: n, limit, type }: Pick<Order, 'side' | 'quantity' | 'limit' | 'type'>, currency: string) =>
  limit === null ? t('trades.at_market', { side: sideName(side), n: quantity(n) })
    : t(type === 'stop' ? 'trades.at_stop' : 'trades.at', { side: sideName(side), n: quantity(n), price: `${price(limit)} ${currency}` })
export const atPrice = (n: number, value: number | null, currency: string) =>
  value === null ? quantity(n) : t('trades.n_at', { n: quantity(n), price: `${value < 10 ? price(value) : num(value, Math.abs(value * 100 - Math.round(value * 100)) > 1e-6 ? 3 : 2)} ${currency}` })
