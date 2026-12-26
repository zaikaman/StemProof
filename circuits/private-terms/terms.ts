import { poseidon3, poseidon10 } from 'poseidon-lite'

export type Deal = {
  campaign: string
  recipient: string
  salt: string
  agreement: string
  price: string
  floor: string
  granted: number
  allowed: number
  start: string
  end: string
  useTime: string
}
export const hex32 = (n: bigint) => n.toString(16).padStart(64, '0')
export function commitments(d: Deal) {
  const brief = poseidon3([d.campaign, d.recipient, d.salt])
  const terms = poseidon10([
    brief,
    d.price,
    d.floor,
    d.allowed,
    d.granted,
    d.start,
    d.end,
    d.useTime,
    d.agreement,
    d.salt,
  ])
  return { terms: hex32(terms), brief: hex32(brief) }
}
