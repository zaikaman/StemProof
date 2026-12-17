// Run the production listener, worker and SQLite migrations in a fresh process
// per restart. Only the external RPC and archive adapters use saved inputs.
import { readFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { LEGACY_TESTNET as TESTNET } from '../../apps/receipt-service/src/config.ts'
import { startServer } from '../../apps/receipt-service/src/server.ts'

const [, , directory, stage] = process.argv
const fixture = name => readFileSync(new URL('../../fixtures/receipts/a/' + name, import.meta.url), 'utf8')
const { hash, fee, status, ...record } = JSON.parse(fixture('capture.json'))

function deny() {
  process.send('unexpected-outbound-request')
  throw new Error('No remote or wallet requests in the receipt service test')
}
Socket.prototype.connect = deny
globalThis.fetch = deny
globalThis.WebSocket = class { constructor() { deny() } }

const service = await startServer({
  directory, host: '127.0.0.1', port: 0,
  origins: ['http://localhost:5173'], profile: { ...TESTNET, exnode: '/unused' },
}, {
  async capture(profile, txHash) {
    if (profile.profile !== TESTNET.profile || txHash !== hash) deny()
    process.send('lookup')
    return stage === 'invisible' ? null : { ...record, txHash, feeStroops: fee }
  },
  async archive(profile, txHash, saved, signal) {
    if (profile.profile !== TESTNET.profile || txHash !== hash ||
        saved.resultMetaXdr !== record.resultMetaXdr) deny()
    process.send('assemble')
    if (stage === 'checkpoint') {
      await new Promise((_, reject) => {
        signal.throwIfAborted()
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
    return fixture('proof.json')
  },
})
process.send(service.port)
process.once('message', async () => {
  await service.close()
  process.disconnect()
})
