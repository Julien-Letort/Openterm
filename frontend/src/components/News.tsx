import { api } from '../api'
import { timeAgo } from '../format'
import { usePolling } from '../hooks'
import { MockTag, Panel, Status } from './Panel'

interface Props {
  symbol: string | null
  active: boolean
  onFocus: () => void
}

export function News({ symbol, active, onFocus }: Props) {
  const { data, error, loading } = usePolling(() => api.news(symbol ?? undefined), 120_000, [symbol])
  return (
    <Panel
      code="N"
      title={<>ACTUALITÉS · <span className="ticker">{symbol ?? 'TOP'}</span></>}
      right={<MockTag source={data?.source} />}
      active={active}
      onFocus={onFocus}
      className="area-n"
    >
      <Status error={error} loading={loading && !data} empty={data?.data.length === 0} />
      <ol className="news">
        {data?.data.map((n, i) => (
          <li key={i}>
            <span className="idx">{String(i + 1).padStart(2, '0')})</span>
            {n.link ? (
              <a href={n.link} target="_blank" rel="noreferrer">
                {n.title}
              </a>
            ) : (
              <span>{n.title}</span>
            )}
            <span className="meta">
              {n.publisher} {timeAgo(n.time)}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  )
}
