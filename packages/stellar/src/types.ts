/** Wire records. Decode untrusted input through the shared Rust bindings first. */
export interface Context {
  networkId: string
  checkout: string
  nativeSac: string
  payer: string
  orderId: string
}

export interface Item {
  slot: number
  musician: string
  source: string
  terms: string
  payee: string
  price: string
  acceptBefore: string
  signature: string
}

export interface Purchase extends Context {
  items: Item[]
}

export interface Terms {
  salt: string
  campaignId: string
  recipientId: string
  editor: string
  useCode: number
  validFrom: string
  validUntil: string
  flags: number
  initialRecipe: string | null
  agreement: string
}

export interface Signer {
  participantId: string
  role: 'musician' | 'editor'
  publicKey: string
  displayLabel: string
  payout?: string
}

export interface Policy {
  schema: 'stemproof/policy/1'
  policyId: string
  issuedAt: string
  networkPassphrase: string
  epoch: string
  firstLedger: number
  lastLedger: number
  protocol: number
  nativeSac: string
  checkout: string
  deploymentWasmHash: string
  validatorFileSha256: string
  signers: Signer[]
}

export interface SignedOrder {
  profile: string
  purchase: Purchase
  privateTerms: Terms[]
}

export interface Attempt {
  txHash: string
  sequence: string
  minTime: string
  maxTime: string
  stage: 'signed_unsent' | 'send_started' | 'confirmed' | 'failed'
  envelopeXdr: string
  ledger: number | null
  resultXdr: string | null
  resultMetaXdr: string | null
  feeStroops: string | null
}
