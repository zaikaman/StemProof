import { Dexie, type Table } from 'dexie'
import type { Attempt, Candidate, SignedOrder } from '@stemproof/stellar'
import type { Status } from './state'

export interface EditionRecord{
  key:string
  orderKey:string
  digest:string
  orderDigest:string
  transactionHash:string
  recipe:string
  masterDigest:string
  signature:string
  createdAt:number
}

export function orderKey({profile, purchase}: {
  profile:string, purchase:{checkout:string,payer:string,orderId:string}
}): string {
  return JSON.stringify([profile,purchase.checkout,purchase.payer,purchase.orderId])
}

export interface OrderRecord extends SignedOrder {
  key: string
  digest: string
  status: Status
  createdAt: number
  updatedAt: number
  checkedAt: number | null
  txHash: string | null
  candidate: Candidate | null
  claim: string | null
  revision: number
  reason: string | null
}

export interface StoredAttempt extends Attempt {
  key: string
  profile: string
  digest: string
  createdAt: number
  updatedAt: number
  imported: boolean
  rpcChecked?: boolean
  registeredAt: number | null
  sendStartedAt: number | null
}

type Reference = [string,string]
export class StudioDB extends Dexie {
  declare projects: Table<{key:string,profile:string,updatedAt:number,data:unknown},string>
  declare sources: Table<{digest:string,blob:Blob,frames:number},string>
  declare orders: Table<OrderRecord,string>
  declare attempts: Table<StoredAttempt,Reference>
  declare proofs: Table<{profile:string,txHash:string,bundle:Uint8Array},Reference>
  declare jobs: Table<{profile:string,txHash:string,state:string,startedAt:number,nextAt:number},Reference>
  declare editions: Table<EditionRecord,string>

  constructor(name = 'stemproof-studio') {
    super(name, {chromeTransactionDurability:'strict'})
    // Adding the payment stores preserves existing draft projects and PCM.
    this.version(1).stores({projects:'key,profile,updatedAt',sources:'digest'})
    this.version(2).stores({
      orders:'key,profile,status,updatedAt',
      attempts:'[profile+txHash],key,[key+createdAt]',
      proofs:'[profile+txHash]',
      jobs:'[profile+txHash],nextAt',
      editions:'key,orderKey',
    })
  }
}

export let db = new StudioDB()
import { forgetTransfer } from '../transferMemory'
export let principal = ''

// Select the local store before mounting Studio. Never migrate anonymous work implicitly.
export function selectPrincipal(id: string) {
  if (id === principal) return
  forgetTransfer()
  db.close()
  principal = id
  db = new StudioDB(id ? 'stemproof-studio-' + id : 'stemproof-studio')
}
