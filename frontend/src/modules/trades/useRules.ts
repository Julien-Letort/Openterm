import { useState } from 'react'
import { proposed, typed } from '../portfolio/values'
import { MOST_FEE, type Strategy } from './strategy'

/** Réglages en cours de saisie ; `rules` est null tant que les frais ne sont pas un nombre possible. */
export function useRules(initial: Strategy) {
  const [value, onChange] = useState(initial)
  const [fee, onFee] = useState(proposed(initial.fee))
  const number = typed(fee) ?? 0
  const wrongFee = !(number >= 0 && number <= MOST_FEE)
  return { rules: wrongFee ? null : { ...value, fee: number }, fields: { value, onChange, fee, onFee, wrongFee } }
}
