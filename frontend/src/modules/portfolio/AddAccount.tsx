import { useRef, useState } from 'react'
import { t } from '../../i18n'
import { href, route } from '../routes'
import { ACCOUNT_TYPES, countries, HOME, type NewAccount } from './accounts'
import { Entered } from './Entered'
import { Box } from './parts'

interface Props {
  /** Noms déjà pris. */
  names: string[]
  currencies: string[]
  onSave: (account: NewAccount) => void
  phone: boolean
}

export function AddAccount({ names, currencies, onSave, phone }: Props) {
  const [account, setAccount] = useState<NewAccount>({ name: '', type: 'ordinary', country: 'FR', currency: 'EUR', broker: null })
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const name = account.name.trim()
  const taken = names.some((n) => n.toLowerCase() === name.toLowerCase())
  const back = href(route('portfolio'))
  const uses = (['name', 'type', 'currency'] as const).map((use) => [t(`new_account.use.${use}`), t(`new_account.use.${use}_text`)])
  const home = HOME[account.type]
  return (
    <>
      <div className="holding-head">
        {phone && <a className="back" href={back} aria-label={t('holding.back')}>←</a>}
        <h2>{t('new_account.add')}</h2>
        {!phone && <a className="back" href={back}>← {t('holding.back')}</a>}
      </div>
      <div className="add-grid">
        <Box code="ACC" title={t('scope.account')}>
          <form ref={form} noValidate onSubmit={(e) => {
            e.preventDefault()
            setSubmitted(true)
            if (name && !taken) onSave({ ...account, name, broker: account.broker?.trim() || null })
            else requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus())
          }}>
            <div className="entries">
              <Entered name={t('new_account.name')} hint={t('new_account.name_hint')} error={taken ? t('new_account.error.taken') : !name && submitted ? t('add.error.required') : undefined}>
                {(props) => <input {...props} autoComplete="off" maxLength={40} value={account.name} onChange={(e) => setAccount({ ...account, name: e.target.value })} />}
              </Entered>
              <Entered name={t('new_account.type')}>
                {(props) => (
                  <select {...props} value={account.type} onChange={(e) => {
                    const type = e.target.value as NewAccount['type']
                    setAccount({ ...account, type, ...HOME[type] })
                  }}>
                    {ACCOUNT_TYPES.map((type) => <option key={type} value={type}>{t(`new_account.type.${type}`)}</option>)}
                  </select>
                )}
              </Entered>
              <Entered name={t('new_account.country')}>
                {(props) => (
                  <select {...props} disabled={!!home} value={account.country} onChange={(e) => setAccount({ ...account, country: e.target.value })}>
                    {countries().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                )}
              </Entered>
              <Entered name={t('new_account.currency')}>
                {(props) => (
                  <select {...props} value={account.currency} onChange={(e) => setAccount({ ...account, currency: e.target.value })}>
                    {currencies.map((c) => <option key={c}>{c}</option>)}
                  </select>
                )}
              </Entered>
              <Entered name={t('new_account.broker')} wide>
                {(props) => <input {...props} autoComplete="off" maxLength={60} value={account.broker ?? ''} onChange={(e) => setAccount({ ...account, broker: e.target.value })} />}
              </Entered>
            </div>
            <p className="notice info">{t('new_account.no_number')}</p>
            <div className="add-actions">
              <button className="action main">{t('new_account.save')}</button>
              <a className="action" href={back}>{t('add.cancel')}</a>
            </div>
          </form>
        </Box>
        <Box code="WHY" title={t('new_account.why')}>
          <dl className="lines">{uses.map(([what, why]) => <div key={what}><dt>{what}</dt><dd>{why}</dd></div>)}</dl>
        </Box>
        <Box code="NEXT" title={t('trades.then')}><p className="note">{t('new_account.then')}</p></Box>
      </div>
    </>
  )
}
