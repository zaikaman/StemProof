import { IconCheck, SleevePrint, formatUtcSeconds } from '@stemproof/ui'
import type { Draft } from './orders/draft'
import type { Status } from './orders/state'
import { parts } from './offers/wire'

export const orderAction: Record<Status, string> = {
  draft: 'Check the saved order.',
  collecting: 'Review the outstanding signatures.',
  approval: 'Review the amounts and destinations before paying.',
  awaiting_wallet: 'Check your wallet for the original request.',
  signed_unsent: 'Resume registration of the signed transaction.',
  registered: 'Check the registered transaction before submitting.',
  pending: 'Check the original transaction. Do not pay again.',
  reconciling: 'Recover evidence for the original transaction. Do not pay again.',
  failed: 'Review the previous attempt before revising.',
  paid: 'Collect payment evidence. Do not pay again.',
  ready: 'Recheck the saved evidence before exporting the WAV.',
}

export function approvals(d: Draft, now: number) {
  if (d.setupOnly || !d.digests.every(Boolean)) return
  const round = d.round
  const frozen = round?.frozen
  const states = parts.map((part, i) => {
    const quote = round?.quotes[i]
    const deadline = quote ? Number(quote.item.acceptBefore) : Infinity
    const status = !quote
      ? 'Awaiting quote'
      : deadline * 1000 <= now
        ? 'Quote expired'
        : !frozen
          ? 'Quote received'
          : round?.consents[i]
            ? 'Signed'
            : 'Awaiting consent'
    return { part, name: d.project.people?.musicians[i]?.name, status, deadline }
  })
  const deadline = Math.min(...states.map((s) => s.deadline))
  const expired = states.find((s) => s.status === 'Quote expired')
  const waiting = expired ?? states.find((s) => s.status.startsWith('Awaiting'))
  const person = waiting?.name || waiting?.part
  const received = states.filter((s) => s.status === (frozen ? 'Signed' : 'Quote received')).length
  const status = expired
    ? 'Request updated quotes'
    : received === 3
      ? frozen
        ? 'Ready for checkout'
        : 'Confirm agreed terms'
      : 'Waiting for ' + (frozen ? 'approvals' : 'quotes') + ' · ' + received + ' of 3 received'
  const next = expired
    ? 'Ask ' + person + ' for a new quote. Changing terms resets approvals.'
    : waiting
      ? (frozen ? 'Next approval from ' : 'Next quote from ') + person
      : frozen
        ? 'Review all three payouts before paying.'
        : 'Check all three prices before sending offers.'
  return {
    states,
    status,
    next,
    deadline,
    timing: Number.isFinite(deadline)
      ? (expired ? 'Expired ' : 'Next deadline · ') + formatUtcSeconds(deadline)
      : '',
    action: received === 3 && frozen ? 'Review checkout' : 'Manage requests',
  }
}

export function Progress({ step }: { step: number }) {
  return (
    <ol aria-label="Licensing steps" className="campaign-progress">
      {['Project details', 'Recordings', 'Contributors', 'Permissions', 'Checkout', 'Delivery'].map(
        (name, i) => (
          <li key={name} aria-current={step === i ? 'step' : undefined} className={i < step ? 'done' : ''}>
            <span>{i < step ? <IconCheck size={13} /> : i + 1}</span>
            {name}
          </li>
        ),
      )}
    </ol>
  )
}
export function Artwork({ title, id }: { title: string; id: string }) {
  return (
    <div className="campaign-sleeve" aria-hidden="true">
      <SleevePrint id={id} />
      <strong>{title}</strong>
      <span>Drums / Bass / Keys</span>
    </div>
  )
}
