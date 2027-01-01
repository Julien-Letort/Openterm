import { locale } from '../../i18n'
import type { Country, Point } from './residence'

export const country = (code: string) => new Intl.DisplayNames(locale(), { type: 'region' }).of(code) ?? code

/** À défaut d'une page sur le point lui-même, celle de l'administration sur la situation internationale d'un particulier. */
const GENERAL: Record<Country, string> = {
  FR: 'https://www.impots.gouv.fr/international-particulier',
  US: 'https://www.irs.gov/individuals/international-taxpayers',
  GB: 'https://www.gov.uk/tax-foreign-income',
}
const PAGES: Partial<Record<Point['id'], Partial<Record<Country, string>>>> = {
  foreign_accounts: {
    FR: 'https://www.impots.gouv.fr/node/9106', // formulaire 3916
    US: 'https://www.irs.gov/businesses/small-businesses-self-employed/report-of-foreign-bank-and-financial-accounts-fbar',
  },
  foreign_fund: { US: 'https://www.irs.gov/form8621' },
}
export const pageOf = (point: Point['id'], of: Country) => PAGES[point]?.[of] ?? GENERAL[of]
