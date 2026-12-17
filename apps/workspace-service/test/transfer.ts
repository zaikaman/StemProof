import assert from 'node:assert/strict'
import { hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { Keypair, Networks } from '@stellar/stellar-sdk'
import type { Page } from '@playwright/test'
import { generate } from '../../studio/src/sealed.ts'

export async function transferFixture(origin:string, subject:string, wallet = Keypair.random()) {
  const nonce = randomUUID()
  const salt = randomBytes(32)
  const address = wallet.publicKey()
  const message = [
    'StemProof: unlock private team files',
    'Only sign on ' + origin + '. Never share this signature.',
    'Workspace account ' + subject, 'Wallet ' + address, 'Transfer ID ' + nonce,
  ].join('\n')
  const signature = wallet.signMessage(Buffer.from(message))
  const pass = Buffer.from(hkdfSync('sha256',signature,salt,'stemproof/transfer-vault/1',32)).toString('hex')
  const {publicKey:key, privateKey:encrypted} = await generate(pass)
  return {pass, wallet, record:{wallet:address, nonce, salt:salt.toString('hex'), key, encrypted}}
}

export async function attachWallet(page:Page, wallet:Keypair, origin:string, project:string) {
  const address = wallet.publicKey()
  // Disposable SDK wallet over the extension message channel. No transaction signing.
  await page.exposeFunction('signApproval', (message: string) => {
    if (message.startsWith('stemproof/enrollment/1/payout\n')) {
      const statement = JSON.parse(message.split('\n')[1]!)
      assert.equal(statement.payout, address)
      assert.equal(statement.publicKey, Buffer.from(wallet.rawPublicKey()).toString('hex'))
      assert.equal(statement.project, project)
    } else if (message.startsWith('StemProof: sign in\n')) {
      const lines = message.split('\n')
      assert.deepEqual(lines.slice(0,4), ['StemProof: sign in',origin,'Stellar Testnet',address])
      assert.equal(lines.length,5)
      assert.match(lines[4]!, /^[a-f0-9]{64}$/)
    } else if (message.startsWith('StemProof: unlock private team files\n')) {
      assert.ok(message.includes('Wallet ' + address))
      assert.ok(message.includes('Only sign on ' + origin + '.'))
    } else assert.match(message, /^StemProof: (sign quote|approve license)\n[a-f0-9]{64}$/)
    return Buffer.from(wallet.signMessage(Buffer.from(message))).toString('base64')
  })
  await page.addInitScript(({address, passphrase}) => {
    window.addEventListener('message', async ({source, data}) => {
      if (source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return
      const response = {source:'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId:data.messageId}
      const send = (value:object) => window.postMessage({...response, ...value}, location.origin)
      switch (data.type) {
        case 'REQUEST_CONNECTION_STATUS': return send({isConnected:true})
        case 'REQUEST_ACCESS':
        case 'REQUEST_PUBLIC_KEY': return send({publicKey:address})
        case 'REQUEST_NETWORK_DETAILS': return send({networkDetails:{network:'TESTNET',networkPassphrase:passphrase}})
        case 'REQUEST_ALLOWED_STATUS': return send({isAllowed:true})
        case 'SUBMIT_BLOB':
          if (data.accountToSign !== address || data.networkPassphrase !== passphrase) return
          return send({signerAddress:address,signedBlob:await (window as Window & {signApproval:(m:string)=>Promise<string>}).signApproval(data.blob)})
      }
    })
  }, {address,passphrase:Networks.TESTNET})

}
