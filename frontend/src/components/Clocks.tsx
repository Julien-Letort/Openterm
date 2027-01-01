import { clock } from '../format'
import { useClock } from '../hooks'

const CLOCKS: [string, string][] = [
  ['NY', 'America/New_York'],
  ['LDN', 'Europe/London'],
  ['PAR', 'Europe/Paris'],
  ['TKY', 'Asia/Tokyo'],
]

export function Clocks() {
  const now = useClock()
  return (
    <span className="clocks">
      {CLOCKS.map(([label, tz]) => (
        <span key={label}>
          {label}{' '}
          <b>{clock(now, tz)}</b>
        </span>
      ))}
    </span>
  )
}
