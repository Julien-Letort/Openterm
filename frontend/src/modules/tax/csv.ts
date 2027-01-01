export type Cell = string | number | null
export type Row = Record<string, Cell>

const quoted = (cell: Cell) => {
  const text = cell === null ? '' : String(cell)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** Fichier CSV : virgules, points décimaux. La marque en tête fait lire les accents à Excel. */
export const csv = (header: string[], rows: Cell[][]) =>
  `\uFEFF${[header, ...rows].map((row) => row.map(quoted).join(',')).join('\r\n')}\r\n`

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Le navigateur lit l'adresse après le clic.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
