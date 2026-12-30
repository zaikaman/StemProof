import { hash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const HORIZON_URL = 'https://horizon-testnet.stellar.org'
const SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org'
const TIMEOUT_MS = 20_000

const LIVE_ENDPOINTS = [
  {
    name: 'Heroku backend /ready',
    url: 'https://stemproof-backend-aeb5366dd044.herokuapp.com/ready',
    check(body) {
      return body?.ready === true
        ? null
        : `expected ready=true, got ${JSON.stringify(body)}`
    },
  },
  {
    name: 'Vercel /api/v2/capabilities',
    url: 'https://stemproof.vercel.app/api/v2/capabilities',
    expectedFixture: 'base',
    check(body, fixtures) {
      const r = body?.readiness
      if (!(r?.read && r?.publish && r?.checkout && r?.recovery)) {
        return `readiness not fully true: ${JSON.stringify(r)}`
      }
      if (body.activeEpoch !== fixtures.baseDeployment.profile) {
        return `activeEpoch ${body.activeEpoch} != ${fixtures.baseDeployment.profile}`
      }
      if (body.checkoutContract !== fixtures.baseDeployment.checkout) {
        return `checkoutContract ${body.checkoutContract} != ${fixtures.baseDeployment.checkout}`
      }
      if (body.wasmHash !== fixtures.baseDeployment.wasmHash) {
        return `wasmHash ${body.wasmHash} != ${fixtures.baseDeployment.wasmHash}`
      }
      return null
    },
  },
  {
    name: 'Vercel /api/v3/capabilities',
    url: 'https://stemproof.vercel.app/api/v3/capabilities',
    expectedFixture: 'v4',
    check(body, fixtures) {
      const r = body?.readiness
      if (!(r?.read && r?.publish && r?.checkout && r?.recovery)) {
        return `readiness not fully true: ${JSON.stringify(r)}`
      }
      if (body.activeEpoch !== fixtures.v4Deployment.profile) {
        return `activeEpoch ${body.activeEpoch} != ${fixtures.v4Deployment.profile}`
      }
      if (body.checkoutContract !== fixtures.v4Deployment.checkout) {
        return `checkoutContract ${body.checkoutContract} != ${fixtures.v4Deployment.checkout}`
      }
      if (body.wasmHash !== fixtures.v4Deployment.wasmHash) {
        return `wasmHash ${body.wasmHash} != ${fixtures.v4Deployment.wasmHash}`
      }
      return null
    },
  },
]

function readJson(relPath) {
  return JSON.parse(readFileSync(resolve(ROOT, relPath), 'utf8'))
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(str) {
  let bits = 0
  let value = 0
  const out = []
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) throw new Error(`Invalid base32 character: ${ch}`)
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Uint8Array.from(out)
}

function crc16Xmodem(bytes) {
  let crc = 0
  for (const b of bytes) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

function decodeContractId(strKey) {
  const raw = decodeBase32(strKey)
  if (raw.length !== 35 || raw[0] !== (2 << 3)) {
    throw new Error(`Invalid Stellar contract ID StrKey: ${strKey}`)
  }
  const payload = raw.subarray(0, 33)
  const expectedCrc = raw[33] | (raw[34] << 8)
  if (crc16Xmodem(payload) !== expectedCrc) {
    throw new Error(`Checksum mismatch for contract ID: ${strKey}`)
  }
  return Buffer.from(raw.subarray(1, 33))
}

function xdrWords(...words) {
  const buf = Buffer.alloc(4 * words.length)
  words.forEach((word, index) => buf.writeUInt32BE(word, 4 * index))
  return buf
}

function persistentKey(contract, ...parts) {
  // ContractData, contract address, SCVal key, persistent durability.
  return Buffer.concat([xdrWords(6, 1), contract, ...parts, xdrWords(1)]).toString('base64')
}

function registeredKey(contract, id) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid verification key ID')
  // Key::ZkVk(id) is a present SCVec with a four-byte symbol and 32-byte Bytes.
  return persistentKey(contract, xdrWords(16, 1, 2, 15, 4), Buffer.from('ZkVk'),
    xdrWords(13, 32), Buffer.from(id, 'hex'))
}

function parseContractInstanceWasmHash(xdrBase64, expectedContractBytes) {
  const buf = Buffer.from(xdrBase64, 'base64')
  if (buf.length < 92) {
    throw new Error(`Contract instance XDR too short (${buf.length} bytes)`)
  }
  const entryType = buf.readUInt32BE(0)
  const ext = buf.readUInt32BE(4)
  const addrType = buf.readUInt32BE(8)
  const contractBytes = buf.subarray(12, 44)
  const keyType = buf.readUInt32BE(44)
  const durability = buf.readUInt32BE(48)
  const valType = buf.readUInt32BE(52)
  const execType = buf.readUInt32BE(56)
  if (entryType !== 6 || ext !== 0 || addrType !== 1 || keyType !== 20 || durability !== 1 || valType !== 19) {
    throw new Error(
      `Unexpected ContractInstance XDR layout: entry=${entryType} ext=${ext} addr=${addrType} key=${keyType} dur=${durability} val=${valType}`,
    )
  }
  if (!contractBytes.equals(expectedContractBytes)) {
    throw new Error('Returned ContractInstance address does not match requested contract')
  }
  if (execType !== 0) {
    throw new Error(`Expected ContractExecutable::Wasm (0), got ${execType}`)
  }
  return buf.subarray(60, 92).toString('hex')
}

async function fetchJson(url, init) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // Leave json null for error reporting below.
    }
    return { status: res.status, ok: res.ok, json, text }
  } finally {
    clearTimeout(timer)
  }
}

function stroopsFromAmount(amountStr) {
  if (typeof amountStr !== 'string' || !/^\d+(\.\d{1,7})?$/.test(amountStr)) {
    throw new Error(`Unexpected Stellar amount format: ${amountStr}`)
  }
  const [whole, frac = ''] = amountStr.split('.')
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, '0'))
}

function orderPayouts(orderJson) {
  const items = orderJson?.purchase?.items
  if (!Array.isArray(items)) return null
  return items.map((item) => ({
    asset: orderJson.purchase.asset === orderJson.purchase.nativeSac ? 'native' : 'credit',
    stroops: BigInt(item.price),
    to: item.payee,
    muxId: item.payeeMuxId ? String(item.payeeMuxId) : undefined,
  }))
}

async function verifyV4Contract(v4Deployment) {
  const label = `Contract PLONK ${v4Deployment.checkout}`
  try {
    const contractBytes = decodeContractId(v4Deployment.checkout)
    const keyXdr = persistentKey(contractBytes, xdrWords(20)) // LedgerKeyContractInstance
    const keys = [keyXdr, registeredKey(contractBytes, v4Deployment.zkVkHash)]
    const rpc = await fetchJson(SOROBAN_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getLedgerEntries',
        params: { keys },
      }),
    })
    if (!rpc.ok || !rpc.json) {
      return { ok: false, label, detail: `Soroban RPC HTTP ${rpc.status}: ${rpc.text.slice(0, 160)}` }
    }
    if (rpc.json.error) {
      return { ok: false, label, detail: `Soroban RPC error: ${JSON.stringify(rpc.json.error)}` }
    }
    const entries = rpc.json.result?.entries
    const instance = entries?.find(entry => entry.key === keyXdr)
    if (!Array.isArray(entries) || entries.length !== keys.length || !instance?.xdr) {
      return { ok: false, label, detail: 'Contract instance not found on Soroban RPC (possibly archived or reset)' }
    }
    const liveWasmHash = parseContractInstanceWasmHash(instance.xdr, contractBytes)
    const registration = entries.find(entry => entry.key === keys[1])
    const vk = readFileSync(resolve(ROOT,'circuits/private-terms/plonk/vk.bin'))
    const expected = Buffer.concat([Buffer.from(keys[1], 'base64').subarray(0,4),xdrWords(0),
      Buffer.from(keys[1], 'base64').subarray(4), xdrWords(13,vk.length),vk])
    if (hash('sha256',vk)!==v4Deployment.zkVkHash ||
        !registration || !Buffer.from(registration.xdr,'base64').equals(expected)) {
      throw Error('Live PLONK registration differs from pinned key')
    }
    if (liveWasmHash !== v4Deployment.wasmHash) {
      return {
        ok: false,
        label,
        detail: `WASM hash mismatch: live=${liveWasmHash} expected=${v4Deployment.wasmHash}`,
      }
    }
    return {
      ok: true,
      label,
      detail: `wasmHash=${liveWasmHash.slice(0, 12)}... latestLedger=${rpc.json.result?.latestLedger ?? '?'}`,
    }
  } catch (err) {
    return { ok: false, label, detail: err instanceof Error ? err.message : String(err) }
  }
}

async function verifyTransaction(spec) {
  const label = `Tx ${spec.name} (${spec.hash.slice(0, 8)}...)`
  try {
    const txRes = await fetchJson(`${HORIZON_URL}/transactions/${spec.hash}`)
    if (!txRes.ok || !txRes.json) {
      return { ok: false, label, detail: `Horizon HTTP ${txRes.status}: ${txRes.text.slice(0, 120)}` }
    }
    const tx = txRes.json
    if (tx.hash !== spec.hash || (spec.source && tx.source_account !== spec.source) ||
        (spec.fee && tx.fee_charged !== spec.fee)) {
      return { ok: false, label, detail: 'Transaction identity or fee mismatch' }
    }
    if (tx.successful !== true) {
      return { ok: false, label, detail: `successful=${tx.successful}` }
    }
    if (tx.ledger !== spec.ledger) {
      return { ok: false, label, detail: `ledger=${tx.ledger}, expected=${spec.ledger}` }
    }

    if (spec.checkout) {
      const opsRes = await fetchJson(`${HORIZON_URL}/transactions/${spec.hash}/operations?limit=20`)
      if (!opsRes.ok || !opsRes.json) {
        return { ok: false, label, detail: `Horizon ops HTTP ${opsRes.status}` }
      }
      const records = opsRes.json._embedded?.records ?? []
      const args = records[0]?.parameters?.map(({ value }) => Buffer.from(value, 'base64'))
      const id = Buffer.concat([xdrWords(18, 1), decodeContractId(spec.checkout)])
      const method = Buffer.concat([xdrWords(15, 11), Buffer.from('checkout_v4'), Buffer.of(0)])
      if (records.length !== 1 || !args?.[0]?.equals(id) || !args[1]?.equals(method) ||
          !args[5]?.equals(xdrWords(3, spec.mode))) throw Error('Wrong Testnet checkout or mode')
      if (spec.payerContract) {
        const payer = Buffer.concat([xdrWords(18, 1), decodeContractId(spec.payerContract)])
        if (!args[2]?.equals(payer)) throw Error('Wrong smart-account payer')
      }
      if (spec.inlinePqKeyCount !== undefined) {
        const expectedPrefix = xdrWords(16, 1, spec.inlinePqKeyCount, 13, 1312)
        if (args[7]?.length !== 20 + spec.inlinePqKeyCount * 1312 ||
            !args[7].subarray(0, 20).equals(expectedPrefix))
          throw Error('Unexpected inline ML-DSA-44 key payload')
      }
      if (spec.mode === 2) {
        // Studio regenerates a randomized proof for the redacted handoff.
        // The key, context and all nine public signals must be identical.
        const wire = spec.receipt.subarray(0, 1220)
        if (wire.length !== 1220 || wire.subarray(0, 4).toString() !== 'ZKPL' ||
            wire.subarray(4, 36).toString('hex') !== spec.vk ||
            args[9]?.length !== 8 + wire.length ||
            !args[9].subarray(0, 8).equals(xdrWords(13, wire.length)) ||
            !args[9].subarray(8, 460).equals(wire.subarray(0, 452)))
          throw Error('Checkout statement differs from the PLONK receipt or key')
      }
      const actual = records.flatMap((op) =>
        (op.asset_balance_changes ?? [])
          .filter((c) => c.type === 'transfer')
          .map((c) => ({
            asset: c.asset_type === 'native' ? 'native' : 'credit',
            assetCode: c.asset_code,
            to: c.to,
            muxId: c.destination_muxed_id ? String(c.destination_muxed_id) : undefined,
            stroops: stroopsFromAmount(c.amount),
          })),
      )
      if (actual.length !== spec.payouts.length) {
        return {
          ok: false,
          label,
          detail: `transfer count ${actual.length} != expected ${spec.payouts.length}`,
        }
      }
      const matchByAddress = spec.payouts.every((p) => Boolean(p.to))
      const sortKey = (p) =>
        `${p.asset}:${matchByAddress ? (p.to ?? '') : ''}:${p.muxId ?? ''}:${p.stroops.toString().padStart(20, '0')}`
      const aSorted = [...actual].sort((x, y) => sortKey(x).localeCompare(sortKey(y)))
      const eSorted = [...spec.payouts].sort((x, y) => sortKey(x).localeCompare(sortKey(y)))
      for (let i = 0; i < eSorted.length; i++) {
        const exp = eSorted[i]
        const got = aSorted[i]
        if (
          got.asset !== exp.asset
          || got.stroops !== exp.stroops
          || (exp.to && got.to !== exp.to)
          || (exp.muxId && got.muxId !== exp.muxId)
          || (exp.assetCode && got.assetCode !== exp.assetCode)
        ) {
          return {
            ok: false,
            label,
            detail: `payout[${i}] mismatch: got=${JSON.stringify({ ...got, stroops: got.stroops.toString() })} exp=${JSON.stringify({ ...exp, stroops: exp.stroops.toString() })}`,
          }
        }
      }
    }

    const payoutNote = spec.payouts?.length
      ? `payouts=${spec.payouts.length}`
      : 'no-public-transfer'
    return {
      ok: true,
      label,
      detail: `ledger=${tx.ledger} fee=${tx.fee_charged} ${payoutNote}`,
    }
  } catch (err) {
    return { ok: false, label, detail: err instanceof Error ? err.message : String(err) }
  }
}

async function verifyEndpoint(ep, fixtures) {
  const label = `Endpoint ${ep.name}`
  try {
    const res = await fetchJson(ep.url)
    if (res.status !== 200 || !res.json) {
      return { ok: false, label, detail: `HTTP ${res.status}: ${res.text.slice(0, 120)}` }
    }
    const err = ep.check(res.json, fixtures)
    if (err) return { ok: false, label, detail: err }
    return { ok: true, label, detail: `HTTP 200 ready` }
  } catch (err) {
    return { ok: false, label, detail: err instanceof Error ? err.message : String(err) }
  }
}

async function main() {
  const v4Deployment = readJson('fixtures/trust/v4-deployment.json')
  const baseDeployment = readJson('fixtures/trust/deployment.json')
  const fixtures = { v4Deployment, baseDeployment }
  const d = v4Deployment
  const purchases = readJson('fixtures/orbit/index.json').transactions
  const transactions = [
    { name: 'PLONK upload', hash: d.uploadTransactionHash, ledger: d.uploadLedger, fee: d.uploadFee },
    { name: 'PLONK deployment', hash: d.transactionHash, ledger: d.ledger, fee: d.fee },
    { name: 'Key registration', hash: d.zkVkTransactionHash, ledger: d.zkVkLedger, fee: d.zkVkFee },
  ]
  for (const [season, slot] of [['Spring', 'a'], ['Winter', 'b']]) {
    const order = readJson(`fixtures/orbit/receipts/${slot}/order.json`)
    const publicTx = purchases.find(tx => tx.name === season)
    const privateTx = purchases.find(tx => tx.name === season + ' PLONK')
    if (!publicTx || !privateTx || order.transactionHash !== publicTx.hash || order.purchase.checkout !== d.checkout)
      throw Error('Missing purchase or mismatched checkout for ' + season)
    const receipt = readFileSync(resolve(ROOT, `fixtures/orbit/compliance/${season.toLowerCase()}.stpf`))
    transactions.push(
      { ...publicTx, checkout: d.checkout, mode: 0, payouts: orderPayouts(order) },
      { ...privateTx, checkout: d.checkout, mode: 2, vk: d.zkVkHash, receipt, payouts: [] },
    )
  }
  const usdcOrder = readJson('fixtures/receipts/usdc/order.json')
  const p26 = readJson('fixtures/trust/protocol-2026.json')
  const byName = new Map(p26.transactions.map((t) => [t.name, t]))
  const tx71Deploy = byName.get('CAP-71 smart-account deploy')
  const tx71Add = byName.get('CAP-71 passkey add_delegate')
  const tx71Checkout = byName.get('CAP-71 delegated checkout')
  const tx84 = byName.get('CAP-84 muxed USDC split')
  const tx87Reg = byName.get('CAP-87 register_pq_key')
  const tx87Checkout = byName.get('CAP-87 hybrid checkout')
  transactions.push(
    { name: tx71Deploy.name, hash: tx71Deploy.hash, ledger: tx71Deploy.ledger, fee: tx71Deploy.fee },
    { name: tx71Add.name, hash: tx71Add.hash, ledger: tx71Add.ledger, fee: tx71Add.fee },
    {
      name: tx71Checkout.name,
      hash: tx71Checkout.hash,
      ledger: tx71Checkout.ledger,
      fee: tx71Checkout.fee,
      checkout: tx71Checkout.contract,
      mode: 0,
      payerContract: p26.smartAccount.contract,
      payouts: [{ asset: 'native', to: p26.cap71Payee, stroops: 20_000_000n }],
    },
    {
      name: tx84.name,
      hash: usdcOrder.txHash,
      ledger: usdcOrder.ledger,
      fee: tx84.fee,
      checkout: usdcOrder.purchase.checkout,
      mode: 0,
      payouts: orderPayouts(usdcOrder).map((p) => ({ ...p, assetCode: 'USDC', to: usdcOrder.purchase.checkout })),
    },
    { name: tx87Reg.name, hash: tx87Reg.hash, ledger: tx87Reg.ledger, fee: tx87Reg.fee },
    {
      name: tx87Checkout.name,
      hash: tx87Checkout.hash,
      ledger: tx87Checkout.ledger,
      fee: tx87Checkout.fee,
      checkout: tx87Checkout.contract,
      mode: 0,
      inlinePqKeyCount: 1,
      payouts: [
        { asset: 'native', to: p26.cap87RegisteredPayee, stroops: 20_000_000n },
        { asset: 'native', to: p26.cap87InlinePayee, stroops: 20_000_000n },
      ],
    },
  )
  const results = await Promise.all([
    verifyV4Contract(d),
    ...transactions.map(verifyTransaction),
    ...(process.argv.includes('--hosted') ? LIVE_ENDPOINTS.map((ep) => verifyEndpoint(ep, fixtures)) : []),
  ])

  let passed = 0
  for (const r of results) {
    if (r.ok) passed += 1
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.label} - ${r.detail}`)
  }
  const failed = results.length - passed
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(`FAIL verify-testnet - ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
