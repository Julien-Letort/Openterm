import { api, type NewsItem } from '../api'
import { newsText } from '../ai'
import { timeAgo } from '../format'
import { usePolling } from '../hooks'
import { label, securityName, t } from '../i18n'
import { MockTag, Panel, Status } from './Panel'

interface Props {
  symbol: string | null
  active: boolean
  onFocus: () => void
}

/** Titre d'une actualité ; les titres simulés sont composés dans la langue affichée. */
function headline(n: NewsItem, symbol: string | null): string {
  if (!n.mock) return n.title
  const topic = symbol ? securityName(symbol, n.topic) : t('news.markets')
  return label(`news.mock.${n.mock}`, '').replace('{topic}', topic)
}

export function News({ symbol, active, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => api.news(symbol ?? undefined), 120_000, [symbol])
  return (
    <Panel
      code="N"
      title={<>{t('news.title')} · <span className="ticker">{symbol ?? 'TOP'}</span></>}
      right={<MockTag source={data?.source} />}
      active={active}
      onFocus={onFocus}
      className="area-n"
      copy={data?.data.length ? () => newsText(symbol, data.data, data.source, (n) => headline(n, symbol)) : undefined}
    >
      <Status error={error} loading={loading && !data} empty={data?.data.length === 0} />
      <ol className="news">
        {data?.data.map((n, i) => (
          <li key={i}>
            <span className="idx">{String(i + 1).padStart(2, '0')})</span>
            {n.link ? (
              <a href={n.link} target="_blank" rel="noreferrer">
                {headline(n, symbol)}
              </a>
            ) : (
              <span>{headline(n, symbol)}</span>
            )}
            <span className="meta">
              {n.mock ? t('news.mock.publisher') : n.publisher} {timeAgo(n.time)}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  )
}
