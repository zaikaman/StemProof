import { StrKey } from '@stemproof/stellar'
import { hex } from './wire'

type Roster = {
  automatic: boolean
  assignment: string | null
  bindings: { role: string; publicKey: string; payout: string | null }[]
}

export async function musicianRoster(space: string, project: string, wallet: string) {
  const response = await fetch('/api/v2/spaces/' + space + '/projects/' + project + '/trust', {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error('Couldn’t check your roster status.')
  const info: Roster = await response.json()
  const verified = !!wallet && info.automatic && info.bindings.some(binding =>
    binding.role === 'musician' && binding.payout === wallet &&
    binding.publicKey === hex(StrKey.decodeEd25519PublicKey(wallet)))
  return { assignment: info.assignment, verified }
}
