import type { PayoutWallet } from '@stemproof/stellar'
import { CATALOG as ARRANGEMENT } from '../../../../packages/stellar/src/deployment'
import { authentic, newDevice, type Device, type Binding } from '../../../../packages/stellar/src/negotiation'
import { request } from './api'

async function storage(id: string, device?: Device): Promise<Device | undefined> {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open('stemproof.negotiations', 1)
    db.onupgradeneeded = () => db.result.createObjectStore('devices')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction('devices', device ? 'readwrite' : 'readonly')
      const store = tx.objectStore('devices')
      const read = store.get(id)
      read.onsuccess = () => {
        if (device && !read.result) store.add(device, id)
      }
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve(read.result ?? device)
      db.result.close()
    }
  })
}

export async function deviceKey(wallet: PayoutWallet, create = false) {
  const id = ARRANGEMENT.checkout + ':' + wallet.account
  const existing = await storage(id)
  if (existing) return existing
  if (!create) throw Error('Use the browser where you authorized this encrypted inbox.')
  const device = await newDevice(wallet.account, (message) => wallet.signMessage(message))
  return (await storage(id, device))!
}

export async function recipientKey(wallet: string): Promise<Binding> {
  const key = await request<Binding | null>('permissions/key/' + wallet, undefined, 'GET', '/api/v3/')
  if (!key || !authentic(wallet, key))
    throw Error(
      'The musician needs to enable encrypted offers on their dashboard before you can send this request.',
    )
  return key
}
