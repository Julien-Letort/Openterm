import { label, t } from '../i18n'
import { usePolling } from '../hooks'
import { csv, download } from '../modules/tax/csv'
import { country } from '../modules/tax/pages'
import { Tax, type FileId, type TaxState } from '../modules/tax/Tax'
import { href, route } from '../modules/routes'
import type { Demo } from './backend'

interface Props {
  demo: Demo
  state: TaxState | null
  onChange: (state: TaxState) => void
  open?: string
  phone: boolean
}

/** Impôts, avec les données d'exemple. Les fichiers sont écrits dans le navigateur. */
export function DemoTax({ demo, state, onChange, open, phone }: Props) {
  const { data } = usePolling(() => demo.tax(), 0, [demo])
  if (!data) return null
  const { year } = data
  const first: TaxState = {
    year, usPerson: data.usPerson, ticked: [],
    stays: { [year]: data.residence.map(({ country, from }) => ({ country, from })), [year - 1]: [{ country: 'FR', from: `${year - 1}-01-01` }] },
    done: [...data.points.filter((p) => p.done).map((p) => `${year}/${p.id}`), ...data.points.map((p) => `${year - 1}/${p.id}`)],
    notes: Object.fromEntries(data.points.flatMap((p) => (p.note ? [[`${year}/${p.id}`, t(p.note)]] : []))),
  }
  const write = (file: FileId) => {
    const rows = demo.taxFile(file)
    const columns = Object.keys(rows[0] ?? {})
    const cell = (column: string, value: string | number | null) =>
      value === null ? '' : column === 'kind' ? label(`transaction.${value}`, String(value))
        : column === 'country' ? country(String(value)) : value === 'missing' ? t('tax.col.by_hand') : value
    // Le nom du fichier dit que ce sont des exemples, même une fois envoyé à quelqu'un.
    download(`demo-${file}.csv`, csv([...columns.map((c) => label(`tax.col.${c}`, c)), t('demo.example')],
      rows.map((row) => [...columns.map((c) => cell(c, row[c])), t('tax.us_yes')])))
  }
  return <Tax years={[year - 1, year]} points={data.points} accounts={data.accounts} files={data.files}
    ratesMissing={data.ratesMissing.map(({ id, asset }) => ({ id, link: href({ ...route('portfolio'), asset }) }))}
    state={state ?? first} onChange={onChange} onExport={write} open={open} onClose={() => { location.hash = href(route('tax')) }} phone={phone} />
}
