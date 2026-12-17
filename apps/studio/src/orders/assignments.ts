import type { Policy } from '@stemproof/stellar'
import type { People } from './project'
import { parts } from '../offers/wire'

// This is the producer's decision for one part. It is never evidence of ownership.
export type Confirmation = {
  policyId: string
  slot: number
  name: string
  publicKey: string
  displayLabel: string
  payout: string
}
export type Musician = {
  name: string
  wallet: string
  signer?: string
  confirmation?: Confirmation | null
}
export function musicianAccount(policy: Policy, key: string | undefined) {
  return policy.signers.find((s) => s.role === 'musician' && s.publicKey === key)
}

export function confirmAssignment(policy: Policy, slot: number, person: Musician): Confirmation {
  const account = musicianAccount(policy, person.signer)
  if (person.signer !== '' && !account)
    throw Error('Choose a reviewed account or explicitly open this part to the roster.')
  return {
    policyId: policy.policyId,
    slot,
    name: person.name.trim(),
    publicKey: account?.publicKey ?? '',
    displayLabel: account?.displayLabel ?? '',
    payout: account?.payout ?? '',
  }
}

export function confirmed(policy: Policy, slot: number, person?: Musician) {
  const saved = person?.confirmation
  if (!saved || !person || (person.signer !== '' && !musicianAccount(policy, person.signer))) return false
  const expected = confirmAssignment(policy, slot, person)
  return (
    saved.policyId === expected.policyId &&
    saved.slot === slot &&
    saved.name === expected.name &&
    saved.publicKey === expected.publicKey &&
    saved.displayLabel === expected.displayLabel &&
    saved.payout === expected.payout
  )
}

export function pendingAssignments(policy: Policy, people?: People) {
  return parts.filter((_, i) => {
    const person = people?.musicians[i]
    return (
      !confirmed(policy, i, person) ||
      !!(person?.signer && people?.musicians.some((other, j) => i !== j && other.signer === person.signer))
    )
  })
}
export function requireAssignments(policy: Policy, people?: People) {
  const pending = pendingAssignments(policy, people)
  if (pending.length || people?.musicians.length !== parts.length)
    throw Error(
      'Confirm a distinct musician account or choose open access for each part. Check ' +
        pending.join(', ') +
        '.',
    )
}

export function checkAssignment(policy: Policy, people: People | undefined, slot: number, key: string) {
  requireAssignments(policy, people)
  const assigned = people?.musicians[slot]?.signer
  if (assigned && assigned !== key)
    throw Error(
      'This quote was signed by a different musician. Check your reviewed roster and ask the assigned musician to sign.',
    )
}
