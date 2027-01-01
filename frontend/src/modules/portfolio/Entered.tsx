import { useId, type ReactNode } from 'react'

/** Un champ, son nom, et dessous une aide ou ce qui ne va pas. */
export function Entered({ name, hint, error, wide, children }: {
  name: string; hint?: ReactNode; error?: string; wide?: boolean
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  const note = error ?? hint
  return (
    <div className={`entry ${wide ? 'wide' : ''}`}>
      <label htmlFor={id}>{name}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined })}
      {note && <small id={`${id}-note`} className={error ? 'wrong' : ''}>{error && <span aria-hidden="true">⚠ </span>}{note}</small>}
    </div>
  )
}
