import { t } from '../i18n'
import { CURRENCIES, type Currency, type Scope } from './scope'

interface Props {
  scope: Scope
  accounts: { id: string; name: string }[]
  onChange: (scope: Scope) => void
}

export function ScopeMenu({ scope, accounts, onChange }: Props) {
  return (
    <div className="scope">
      <label>
        {t('scope.account')}
        <select value={scope.account ?? ''} onChange={(e) => onChange({ ...scope, account: e.target.value || null })}>
          <option value="">{t('scope.all')}</option>
          {accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label>
        {t('scope.currency')}
        <select value={scope.currency} onChange={(e) => onChange({ ...scope, currency: e.target.value as Currency })}>
          {CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}
        </select>
      </label>
    </div>
  )
}
