import { Fingerprint } from '@stemproof/ui'
import type { Review } from './types'

export function Compare({ a, b }: { a: Review; b: Review }) {
  const first = a.report.context.masterDigest
  const second = b.report.context.masterDigest
  const conflicts: [string,string,string][] = []
  function compare(label: string, x?: string | null, y?: string | null) {
    if (x && y && x !== y) conflicts.push([label,x,y])
  }
  const x = a.manifest, y = b.manifest
  compare('PCM digest', first, second)
  compare('Edition', a.report.context.editionDigest, b.report.context.editionDigest)
  compare('Order', a.report.context.orderDigest, b.report.context.orderDigest)
  compare('Transaction', x?.edition.transactionHash, y?.edition.transactionHash)
  compare('Editor', x?.edition.editor, y?.edition.editor)
  compare('Recipe', x?.edition.recipe, y?.edition.recipe)
  if (x && y) x.privateTerms.forEach((grant, i) => {
    for (const key of ['campaignId','recipientId','useCode','validFrom','validUntil','flags','editor'] as const) {
      compare('Slot ' + i + ' · ' + key, String(grant[key]), String(y.privateTerms[i]![key]))
    }
    const one = x.purchase.items[i]!, two = y.purchase.items[i]!
    for (const key of ['musician','source','terms','price','payee'] as const) {
      compare('Slot ' + i + ' · ' + key, one[key], two[key])
    }
  })
  return <section className="compare">
    <h3>{!first || !second ? 'Audio comparison unavailable' : first === second ? 'Identical audio' : 'Different audio'}</h3>
    {conflicts.length > 0 && <details>
      <summary>Show differences</summary>
      <div className="overflow-x-auto"><table>
        <thead><tr><th>Field</th><th>Master A</th><th>Master B</th></tr></thead>
        <tbody>{conflicts.map(([label,left,right]) => <tr key={label}>
          <th>{label}</th><td><Fingerprint label={label + ' A'} value={left}/></td>
          <td><Fingerprint label={label + ' B'} value={right}/></td>
        </tr>)}</tbody>
      </table></div>
    </details>}
  </section>
}
