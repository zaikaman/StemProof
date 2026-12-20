import { db } from '../orders/db'
import { backupMix, history, restoreMix } from '../catalog/mixRecovery'
import { backupOrders, importRecoveryFile } from './recoveryExport'
import type { Cloud, RemoteFile } from './cloudFiles'
import { fingerprint } from './accountCache'

export async function purchases(account: string) {
  const [quick, mixes] = await Promise.all([
    db.orders.where('account').equals(account).toArray(), history(account),
  ])
  return [
    ...quick.map(row => ({
      name: 'quick/' + row.txHash,
      signature: [row.digest, row.attempt, row.expired, row.proof?.length],
      backup: (password: string) => backupOrders(account, password, [row]),
    })),
    ...mixes.map(row => ({
      name: 'mix/' + row.txHash,
      signature: [row.digest, row.proof?.length],
      backup: (password: string) => backupMix(row, password),
    })),
  ]
}

export type Backups = Record<string, RemoteFile & { signature: string }>
export async function savePurchases(cloud: Cloud, password: string, prior: Backups,
  rows: Awaited<ReturnType<typeof purchases>>) {
  const backups = { ...prior }
  for (const row of rows) {
    const signature = await fingerprint(row.signature)
    if (backups[row.name]?.signature === signature) continue
    const blob = await row.backup(password)
    const file = await cloud.upload(row.name, new Uint8Array(await blob.arrayBuffer()))
    backups[row.name] = { ...file, signature }
  }
  return backups
}

export async function recoverPurchases(cloud: Cloud, password: string, account: string, files: Backups) {
  const existing = new Map((await purchases(account)).map(row => [row.name, row.signature]))
  for (const [name, file] of Object.entries(files)) {
    if (existing.has(name) && await fingerprint(existing.get(name)) === file.signature) continue
    const bytes = await cloud.download(name, file)
    const backup = new File([bytes], 'account-backup')
    if (name.startsWith('mix/')) await restoreMix(backup, password, account)
    else await importRecoveryFile(backup, password, account)
  }
}
