import { label, t, type Params } from './i18n'

/** Erreur décrite par le serveur : un code, et parfois une cause (autre code ou message brut). */
interface Detail {
  code: string
  params?: Params
  reason?: Detail | string
}

export class ApiError extends Error {
  readonly detail: Detail
  constructor(detail: Detail) {
    super(detail.code)
    this.detail = detail
  }
}

export function httpError(status: number, body: unknown): ApiError {
  const detail = (body as { detail?: Partial<Detail> } | null)?.detail
  return new ApiError(typeof detail?.code === 'string' ? (detail as Detail) : { code: 'http', params: { status } })
}

function describe({ code, params = {}, reason }: Detail): string {
  const cause = typeof reason === 'object' ? describe(reason) : (reason ?? '')
  const text = label(`error.${code}`, t('error.http', { status: code }))
  return text.replace(/\{(\w+)\}/g, (hole, name) => (name === 'reason' ? cause : String(params[name] ?? hole)))
}

export const errorText = (e: Error) => (e instanceof ApiError ? describe(e.detail) : e.message)
