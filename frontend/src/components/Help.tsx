const ROWS: [string, string][] = [
  ['AAPL', 'Charger un titre (graphique, fiche et actualités)'],
  ['AAPL GP 6M', 'Graphique sur une période : 1D 5D 1M 3M 6M YTD 1Y 5Y MAX'],
  ['MC.PA DES', 'Fiche société (suffixes : .PA Paris, .DE Francfort, .AS Amsterdam, .L Londres)'],
  ['TSLA N', 'Actualités du titre'],
  ['TOP', 'Actualités générales des marchés'],
  ['ADD NVDA SAP.DE', 'Ajouter à la liste de suivi'],
  ['DEL NVDA', 'Retirer de la liste de suivi'],
  ['EURUSD=X · GC=F · ^FCHI', 'Devises, contrats à terme, indices'],
  ['↑ / ↓ · Échap', 'Historique des commandes · effacer'],
  ['F1 … F5', 'Aide · Graphique · Description · Actualités · Marchés'],
]

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="help" onClick={(e) => e.stopPropagation()}>
        <header>
          AIDE · COMMANDES <button onClick={onClose}>×</button>
        </header>
        <table>
          <tbody>
            {ROWS.map(([cmd, desc]) => (
              <tr key={cmd}>
                <td className="ticker">{cmd}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dim">Tapez n'importe où pour écrire dans la ligne de commande. Entrée pour valider.</p>
      </div>
    </div>
  )
}
