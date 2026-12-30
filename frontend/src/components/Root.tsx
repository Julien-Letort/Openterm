import { useEffect, useState } from 'react'
import App from '../App'
import { forgetDevice } from '../preferences'
import { Deleted } from './DeleteAccount'

/** L'interface, ou la page qui la remplace une fois le compte supprimé. */
export function Root() {
  const [deleted, setDeleted] = useState(false)
  useEffect(() => {
    if (deleted) forgetDevice() // après le retrait de l'interface, qui ne peut donc plus rien enregistrer
  }, [deleted])
  return deleted ? <Deleted /> : <App onDeleted={() => setDeleted(true)} />
}
