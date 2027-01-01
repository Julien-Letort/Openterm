import { getLang, t } from '../i18n'

const rows = (): [string, string][] => [
  ['AAPL', t('help.load')],
  ['AAPL GP 6M', t('help.chart')],
  ['MC.PA DES', t('help.des')],
  ['TSLA N', t('help.news')],
  ['TOP', t('help.top')],
  ['ADD NVDA SAP.DE', t('help.add')],
  ['DEL NVDA', t('help.del')],
  ['AAPL MSFT 7203.T COMP', t('help.compare')],
  ['EQ · FX · CMDTY · CRYPTO', t('help.screens')],
  ['YCRV · YCRV EU', t('help.curve')],
  ['ECO · ECO EU · ECO FR', t('help.eco')],
  ['AAPL OMON · OMON', t('help.options')],
  ['AAPL IVOL', t('help.ivol')],
  [t('help.study.command'), t('help.study')],
  [t('help.draw.command'), t('help.draw')],
  [t('help.movers.command'), t('help.movers')],
  [t('help.layout.command'), t('help.layout')],
  [t('help.layout_save.command'), t('help.layout_save')],
  ['COPY', t('help.copy')],
  ['EURUSD=X · GC=F · ^FCHI', t('help.symbols')],
  [t('help.keys.command'), t('help.keys')],
  ['F1 … F5', t('help.fkeys1')],
  ['F6 … F10', t('help.fkeys2')],
]

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="help" onClick={(e) => e.stopPropagation()}>
        <header>
          {t('help.title')} <button onClick={onClose}>×</button>
        </header>
        <table>
          <tbody>
            {rows().map(([cmd, desc]) => (
              <tr key={cmd}>
                <td className="ticker">{cmd}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dim">
          {t('help.footer')}
        </p>
        <p>
          <a href={`/terms.${getLang()}.html`} target="_blank" rel="noopener">{t('help.terms')}</a> ·{' '}
          <a href={t('privacy.page')} target="_blank" rel="noopener">{t('privacy.title')}</a> ·{' '}
          <a href={t('notice.page')} target="_blank" rel="noopener">{t('notice.title')}</a>
        </p>
      </div>
    </div>
  )
}
