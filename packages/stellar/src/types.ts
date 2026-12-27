/** Wire records. Decode untrusted input through the shared Rust bindings first. */
export interface Context {
  readonly networkId: string
  readonly checkout: string
  readonly nativeSac: string
  readonly payer: string
  readonly orderId: string
}

export interface Item {
  readonly asset?: string
  readonly payeeMuxId?: string | null
  readonly pqKeyId?: string | null
  readonly inlinePqIndex?: number
  readonly pqSig?: string
  readonly walletPqBindingSig?: string
  readonly slot: number
  readonly musician: string
  readonly source: string
  readonly terms: string
  readonly payee: string
  readonly price: string
  readonly minPrice: string
  readonly allowedFlags: number
  readonly grantedFlags: number
  readonly useCode: number
  readonly validFrom: string
  readonly validUntil: string
  readonly agreementDigest: string
  readonly grantSignature: string
}

export type StandingGrantInput = Pick<Context, 'networkId' | 'checkout' | 'nativeSac'> &
  Omit<Item, 'terms' | 'price' | 'grantedFlags' | 'grantSignature' | 'pqSig' | 'inlinePqIndex' | 'walletPqBindingSig'>

export interface InlineGrantProof {
  readonly publicKey: string
  readonly walletPqBindingSig: string
  readonly pqSig: string
}

export interface Purchase extends Context {
  readonly asset?: string
  readonly inlinePqKeys?: string[]
  readonly items: Item[]
}

export interface Terms {
  readonly salt: string
  readonly campaignId: string
  readonly recipientId: string
  readonly editor: string
  readonly useCode: number
  readonly validFrom: string
  readonly validUntil: string
  readonly flags: number
  readonly initialRecipe: string | null
  readonly agreement: string
}

export interface Signer {
  readonly participantId: string
  readonly role: 'musician' | 'editor'
  readonly publicKey: string
  readonly displayLabel: string
  readonly payout?: string
}

export interface Policy {
  readonly schema: 'stemproof/policy/2'
  readonly policyId: string
  readonly issuedAt: string
  readonly networkPassphrase: string
  readonly epoch: string
  readonly firstLedger: number
  readonly lastLedger: number
  readonly protocol: number
  readonly nativeSac: string
  readonly checkout: string
  readonly deploymentWasmHash: string
  readonly validatorFileSha256: string
  readonly signers?: Signer[]
}

export type TrustSnapshot = Readonly<Pick<Policy,
  'epoch' | 'policyId' | 'firstLedger' | 'lastLedger' | 'validatorFileSha256'
> & { policySha256: string }>

export interface SignedOrder {
  readonly profile: string
  readonly purchase: Purchase
  readonly privateTerms: Terms[]
}

export interface Attempt {
  readonly txHash: string
  readonly sequence: string
  readonly minTime: string
  readonly maxTime: string
  readonly stage: 'signed_unsent' | 'send_started' | 'confirmed' | 'failed'
  readonly envelopeXdr: string
  readonly ledger: number | null
  readonly resultXdr: string | null
  readonly resultMetaXdr: string | null
  readonly feeStroops: string | null
  readonly feeBump?: boolean
  readonly outerTxHash?: string
  readonly innerTxHash?: string
  readonly feePayer?: string
}
