/** Pays où l'on a vécu dans l'année, et ce qu'ils font apparaître à vérifier. */
export const COUNTRIES = ['FR', 'US', 'GB'] as const
export type Country = (typeof COUNTRIES)[number]
export type UsPerson = 'yes' | 'no' | 'unknown'
export const US_PERSON: UsPerson[] = ['yes', 'no', 'unknown']

/** Un séjour commence un jour de l'année, et finit la veille du suivant. */
export interface Stay {
  country: Country
  from: string
}
export interface Point {
  id: 'foreign_accounts' | 'foreign_fund' | 'pea' | 'isa'
  /** Pays pour lesquels vérifier ce point. */
  countries: Country[]
  accounts: string[]
  symbols: string[]
}
export interface TaxAccount {
  id: string
  name: string
  country: string
}

const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const withEnds = (stays: Stay[], year: number) => stays.map((stay, i) => {
  const to = stays[i + 1] ? iso(Date.parse(stays[i + 1].from) - DAY) : `${year}-12-31`
  return { ...stay, to, days: Math.round((Date.parse(to) - Date.parse(stay.from)) / DAY) + 1 }
})

/** Chaque séjour commence dans l'année, et après le début du précédent. */
export const isInOrder = (stays: Stay[], year: number, i: number) =>
  i === 0 || (stays[i].from > stays[i - 1].from && stays[i].from <= `${year}-12-31`)

/** Date proposée pour un pays de plus : le milieu du dernier séjour ; null s'il ne dure qu'un jour. */
export function nextStart(stays: Stay[], year: number): string | null {
  const last = withEnds(stays, year).at(-1)!
  return last.days > 1 ? iso(Date.parse(last.from) + Math.floor(last.days / 2) * DAY) : null
}

/** Points à vérifier, limités aux pays concernés. Les États-Unis le sont aussi par la citoyenneté, même non précisée. */
export function toCheck(points: Point[], accounts: TaxAccount[], stays: Stay[], usPerson: UsPerson): Point[] {
  const concerned = COUNTRIES.filter((c) => stays.some((s) => s.country === c) || (c === 'US' && usPerson !== 'no'))
  return points.flatMap((point) => {
    let countries = point.countries.filter((c) => concerned.includes(c))
    if (point.id !== 'foreign_accounts') return countries.length ? [{ ...point, countries }] : []
    const abroad = (country: Country) => accounts.filter((a) => point.accounts.includes(a.id) && a.country !== country)
    countries = countries.filter((c) => abroad(c).length)
    const kept = point.accounts.filter((id) => countries.some((c) => abroad(c).some((a) => a.id === id)))
    return countries.length ? [{ ...point, countries, accounts: kept }] : []
  })
}
