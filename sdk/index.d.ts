import type { Report } from './report.js'
export type * from './report.js'

export interface VerificationInput {
  wav: Uint8Array
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  backup?: Uint8Array
}

/** Returns all verdicts including fail and unknown. Throws on invalid inputs or engine errors. */
export function verify(input: VerificationInput): Report
export const limits: Readonly<Record<"wav" | "backup" | "proof" | "record" | "evidence", number>>
export function withinLimit(kind: keyof typeof limits, bytes: number): boolean
