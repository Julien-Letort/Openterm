const ROWS: [string, string][] = [
  ['AAPL', 'Charger un titre (graphique, fiche et actualités)'],
  ['AAPL GP 6M', 'Graphique sur une période : 1D 5D 1M 3M 6M YTD 1Y 5Y MAX'],
  ['MC.PA DES', 'Fiche société (suffixes : .PA Paris, .DE Francfort, .AS Amsterdam, .L Londres)'],
  ['TSLA N', 'Actualités du titre'],
  ['TOP', 'Actualités générales des marchés'],
  ['ADD NVDA SAP.DE', 'Ajouter à la liste de suivi'],
  ['DEL NVDA', 'Retirer de la liste de suivi'],
  ['AAPL MSFT 7203.T COMP', 'Comparer jusqu\u2019à 6 titres (performance en %), ex. ^FCHI ^GDAXI COMP 5Y'],
  ['EQ · FX · CMDTY · CRYPTO', 'Écrans actions (indices, secteurs), devises, matières premières, crypto'],
  ['YCRV · YCRV EU', 'Courbe des taux américaine · zone euro'],
  ['ECO · ECO EU · ECO FR', 'Économie : inflation, chômage, PIB, taux directeurs Fed et BCE'],
  ['AAPL OMON · OMON', 'Options : chaîne par échéance, volumes, intérêt ouvert, vol. implicite (titres américains)'],
  ['AAPL IVOL', 'Volatilité : historique, implicite, smile, structure par échéance'],
  ['VOL · MOST · MOST HAUSSES', 'Indices de volatilité (VIX…) · valeurs les plus actives, hausses, baisses (US)'],
  ['LYT · LYT GRAPHIQUE', 'Dispositions des panneaux : menu · charger un modèle ou une disposition enregistrée'],
  ['LYT SAVE nom · LYT DEL nom', 'Enregistrer · supprimer la disposition actuelle (LYT RESET, LYT LOCK)'],
  ['EURUSD=X · GC=F · ^FCHI', 'Devises, contrats à terme, indices'],
  ['↑ / ↓ · Échap', 'Historique des commandes · effacer, puis revenir au titre'],
  ['F1 … F5', 'Aide · Titre · Description · Actualités · Marchés'],
  ['F6 … F10', 'Actions · Devises · Taux · Matières premières · Crypto'],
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
        <p className="dim">
          Tapez n'importe où pour écrire dans la ligne de commande. Entrée pour valider. Déplacez un panneau par sa barre
          de titre, redimensionnez-le par ses bords.
        </p>
        <p>
          <a href="/confidentialite.html" target="_blank" rel="noreferrer">Politique de confidentialité</a>
        </p>
      </div>
    </div>
  )
}
