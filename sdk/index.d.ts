import type { Report } from './report.js'
export type * from './report.js'
export type VectorName = 'grant' | 'treasury' | 'delegate' | 'sealed' | 'opened' | 'wrong-key' | 'compliance' | 'wrong-brief'
export interface VectorResult { overall: Report['overall']; reasons: string[] }
export function runVector(name: VectorName): VectorResult

export interface VerificationInput {
  wav: Uint8Array
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  backup?: Uint8Array
}

export type SettlementTrust = Pick<VerificationInput, 'policy' | 'validators'>

/** Returns all verdicts including fail and unknown. Throws on invalid inputs or engine errors. */
export function verifyConfidential(receipt: Uint8Array, viewKey: Uint8Array | undefined, trust: SettlementTrust): import('./report.js').ConfidentialReport
export function peekMasterDigest(bytes: Uint8Array): string
export function verify(input: VerificationInput): Report
export const limits: Readonly<Record<"zkpf" | "conf" | "wav" | "backup" | "proof" | "record" | "evidence", number>>
export function withinLimit(kind: keyof typeof limits, bytes: number): boolean
export function verifyCompliance(receipt: Uint8Array, briefCommitment: string, trust: SettlementTrust): import('./report.js').ComplianceReport
