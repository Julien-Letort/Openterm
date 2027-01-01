import { href, route } from '../routes'

/** Adresse où saisir le prix d'un titre que rien ne cote. */
export const priceLink = (asset: string) => href({ ...route('portfolio'), price: asset })
