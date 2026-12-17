import { review } from '@stemproof/generated/stemproof.js'
import { eligibility, withEvidence, type Inputs, type Mode } from './eligibility'

export function write(input: Inputs, mode: Mode) {
  if (!eligibility(input)[mode]) throw Error('Delivery is outside the approved permissions.')
  return withEvidence(input, (ctx, ...args) => ctx.write(mode, ...args))
}
