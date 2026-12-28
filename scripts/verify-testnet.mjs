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

function buildContractInstanceLedgerKeyXdr(contractIdHexOrBytes) {
  const buf = Buffer.alloc(4 + 4 + 32 + 4 + 4)
  buf.writeUInt32BE(6, 0) // LedgerEntryType::ContractData
  buf.writeUInt32BE(1, 4) // ScAddress::Contract
  contractIdHexOrBytes.copy(buf, 8)
  buf.writeUInt32BE(20, 40) // ScVal::LedgerKeyContractInstance
  buf.writeUInt32BE(1, 44) // ContractDataDurability::Persistent
  return buf.toString('base64')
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
    asset: orderJson.purchase.asset ? 'credit' : 'native',
    stroops: BigInt(item.price),
    to: orderJson.purchase.asset ? undefined : item.payee,
    muxId: item.payeeMuxId ? String(item.payeeMuxId) : undefined,
  }))
}

async function verifyV4Contract(v4Deployment) {
  const label = `Contract v4 ${v4Deployment.checkout}`
  try {
    const contractBytes = decodeContractId(v4Deployment.checkout)
    const keyXdr = buildContractInstanceLedgerKeyXdr(contractBytes)
    const rpc = await fetchJson(SOROBAN_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getLedgerEntries',
        params: { keys: [keyXdr] },
      }),
    })
    if (!rpc.ok || !rpc.json) {
      return { ok: false, label, detail: `Soroban RPC HTTP ${rpc.status}: ${rpc.text.slice(0, 160)}` }
    }
    if (rpc.json.error) {
      return { ok: false, label, detail: `Soroban RPC error: ${JSON.stringify(rpc.json.error)}` }
    }
    const entries = rpc.json.result?.entries
    if (!Array.isArray(entries) || entries.length !== 1 || !entries[0]?.xdr) {
      return { ok: false, label, detail: 'Contract instance not found on Soroban RPC (possibly archived or reset)' }
    }
    const liveWasmHash = parseContractInstanceWasmHash(entries[0].xdr, contractBytes)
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
    if (tx.successful !== true) {
      return { ok: false, label, detail: `successful=${tx.successful}` }
    }
    if (tx.ledger !== spec.ledger) {
      return { ok: false, label, detail: `ledger=${tx.ledger}, expected=${spec.ledger}` }
    }

    if (spec.payouts && spec.payouts.length > 0) {
      const opsRes = await fetchJson(`${HORIZON_URL}/transactions/${spec.hash}/operations?limit=20`)
      if (!opsRes.ok || !opsRes.json) {
        return { ok: false, label, detail: `Horizon ops HTTP ${opsRes.status}` }
      }
      const records = opsRes.json._embedded?.records ?? []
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
  const orderA = readJson('fixtures/receipts/a/order.json')
  const orderB = readJson('fixtures/receipts/b/order.json')
  const orderUsdc = readJson('fixtures/receipts/usdc/order.json')
  const fixtures = { v4Deployment, baseDeployment, orderA, orderB, orderUsdc }

  const transactions = [
    {
      name: 'Spring',
      hash: orderA.transactionHash,
      ledger: 6301558,
      payouts: orderPayouts(orderA),
    },
    {
      name: 'Winter',
      hash: orderB.transactionHash,
      ledger: 6301576,
      payouts: orderPayouts(orderB),
    },
    {
      name: 'Private counteroffer',
      hash: '870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37',
      ledger: 6360708,
      payouts: [
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 70_000_000n },
      ],
    },
    {
      name: 'Unified v4 recovery',
      hash: '2fe04b47cda0ab8283bda1a53e54f38345ac63d6f85b1506df794a2a9effddf6',
      ledger: 6470076,
      payouts: [
        { asset: 'native', stroops: 10_000_000n },
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 30_000_000n },
      ],
    },
    {
      name: 'Three-slot regression',
      hash: 'ff660c6e4d14d462fb11df881b20b7624eb24af818b1c0a48589f88df9f275f3',
      ledger: 6471170,
      payouts: [
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 30_000_000n },
        { asset: 'native', stroops: 40_000_000n },
      ],
    },
    {
      name: 'Hardened delegate',
      hash: '7700eb4c9e9ee3bf1e320bd318562affeb4a9212a29583ebf5439ef0d33e6a03',
      ledger: 6473284,
      payouts: [{ asset: 'native', stroops: 10_000_000n }],
    },
    {
      name: 'Pilot hybrid PQ',
      hash: 'd00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6',
      ledger: 6441039,
      payouts: [
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 20_000_000n },
      ],
    },
    {
      name: 'Pilot USDC + muxed',
      hash: orderUsdc.txHash,
      ledger: orderUsdc.ledger,
      payouts: orderPayouts(orderUsdc).map((p) => ({ ...p, assetCode: 'USDC' })),
    },
    {
      name: 'Pilot passkey',
      hash: 'c8051778fb7861d05c1c8d7b7572958f0402ff57100a57f81fb9c7c7fffd766c',
      ledger: 6448917,
      payouts: [{ asset: 'native', stroops: 100_000_000n }],
    },
    {
      name: 'Pilot Supervisor',
      hash: '7710705dec3d7fd211361d4ead9624fb50970cc28f3613ae1166f1ea2a0f8358',
      ledger: 6452995,
      payouts: [
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 20_000_000n },
        { asset: 'native', stroops: 20_000_000n },
      ],
    },
    {
      name: 'Pilot confidential',
      hash: '34e6cfb037801096010da35a8f5dbd5b0e0bfa14f0e6c57fb875dd418fdb6369',
      ledger: 6457438,
      payouts: [],
    },
    {
      name: 'Pilot ZK compliance',
      hash: '0be318a893d04d86a18a5f303dd6dec57fbf0eda5f454aee4398965f1cc88674',
      ledger: 6458143,
      payouts: [],
    },
    {
      name: 'Pilot fleet upgrade',
      hash: 'fb22079831b1c718e66f821f250ed4d87fcfc276bc2fcf124dfc66ad84d3d52b',
      ledger: 6464265,
      payouts: [],
    },
  ]

  const results = await Promise.all([
    verifyV4Contract(v4Deployment),
    ...transactions.map(verifyTransaction),
    ...LIVE_ENDPOINTS.map((ep) => verifyEndpoint(ep, fixtures)),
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
