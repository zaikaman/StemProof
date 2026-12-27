import { useCallback, useEffect, useState } from 'react'
import { StrKey, testnetTxUrl } from '@stemproof/stellar'
import {
  ActionDialog,
  Fingerprint,
  IconDownload,
  IconExternalLink,
  IconShieldCheck,
  IconUpload,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import {
  pqKeyFromSeed,
  pqPopMessage,
  pqSign,
  pqVerify,
} from '@stemproof/generated/stemproof.js'
import { ARRANGEMENT_V4_PQ, CATALOG } from '../../../../packages/stellar/src/deployment'
import {
  PQ_ALGORITHM,
  PQ_CTX_EDITION,
  PQ_CTX_POP,
  PQ_CTX_PRIVATE_GRANT,
  PQ_CTX_STANDING_GRANT,
  bytesToHex,
  formatWalletPqBindText,
  hexToBytes,
  unwrapPqSeed,
  wrapPqSeed,
  type PqKeyRecord,
} from '../../../../packages/stellar/src/pqKeys'
import {
  readOnChainPqKey,
  simulateRegisterPqKeyFee,
  submitRegisterPqKey,
} from '../../../../packages/stellar/src/pqTx'
import { db } from '../orders/db'
import { useWallet } from '../wallet/WalletContext'
import { createPqKeyBackupFile, importPqKeyBackupFile } from '../workspace/recoveryExport'
import { authorize } from './api'
import { bytesToBase64, listPqKeys, pqBindDigestHex, sha256Bytes } from './pqSigning'
import './pq-key.css'

const textEnc = (value: string) => new TextEncoder().encode(value)

interface SelfTestResult {
  keyId: string
  standingOk: boolean
  editionRejected: boolean
  privateRejected: boolean
  tamperedRejected: boolean
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function PqKeyBadge({
  owner,
  compact = false,
  roleLabel = 'ML-DSA-44',
}: {
  owner?: string | undefined
  compact?: boolean
  roleLabel?: string
}) {
  const { wallet } = useWallet()
  const targetOwner = owner ?? wallet?.account
  const [open, setOpen] = useState(false)
  const [keys, setKeys] = useState<PqKeyRecord[]>([])
  const [loaded, setLoaded] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [feeEstimate, setFeeEstimate] = useState<string | null>(null)
  const [selfTest, setSelfTest] = useState<SelfTestResult | null>(null)

  const refresh = useCallback(async () => {
    if (!targetOwner) {
      setKeys([])
      setLoaded(true)
      return
    }
    try {
      const rows = await listPqKeys(targetOwner)
      setKeys(rows)
    } catch {
      setKeys([])
    } finally {
      setLoaded(true)
    }
  }, [targetOwner])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const active = keys[0]
  const keyMatchesCatalog = Boolean(
    active && active.networkId === CATALOG.networkId && active.deploymentEpoch === CATALOG.epoch,
  )
  const canTransact = Boolean(wallet && (!owner || wallet.account === owner))
  const mismatchMessage = active && !keyMatchesCatalog
    ? active.networkId === ARRANGEMENT_V4_PQ.networkId && active.deploymentEpoch === ARRANGEMENT_V4_PQ.epoch
      ? `This key is bound to v4-pq (${ARRANGEMENT_V4_PQ.checkout.slice(0, 6)}…) instead of the active catalog contract (${CATALOG.checkout.slice(0, 6)}…). It cannot be registered or used to sign for this catalog. Rotate your PQ key to bind a new key to the active catalog.`
      : `This key is bound to ${active.deploymentEpoch}, not the active catalog contract ${CATALOG.epoch} (${CATALOG.checkout.slice(0, 6)}…). Rotate your PQ key to bind a new key to this catalog.`
    : ''

  async function handleGenerate() {
    if (!wallet) {
      setError('Connect your Stellar wallet before generating a bound ML-DSA-44 key.')
      return
    }
    if (passphrase.length < 8) {
      setError('Enter a passphrase of at least 8 characters to encrypt your key.')
      return
    }
    setBusy('Generating ML-DSA-44 key in WebAssembly…')
    setError('')
    setNotice('')
    setFeeEstimate(null)
    setSelfTest(null)
    let seed: Uint8Array | undefined
    try {
      seed = crypto.getRandomValues(new Uint8Array(32))
      const info = JSON.parse(pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
      const publicKey = hexToBytes(info.publicKey)
      const wrapped = await wrapPqSeed(seed, passphrase)

      setBusy('Signing ML-DSA-44 proof-of-possession…')
      const netBytes = hexToBytes(CATALOG.networkId)
      const contractBytes = StrKey.decodeContract(CATALOG.checkout)
      const ownerBytes = StrKey.decodeEd25519PublicKey(wallet.account)
      const kidBytes = hexToBytes(info.keyId)
      const popMsg = pqPopMessage(netBytes, contractBytes, ownerBytes, kidBytes)
      const popSigBytes = pqSign(seed, popMsg, textEnc(PQ_CTX_POP))
      const popSig = bytesToHex(popSigBytes)

      setBusy('Approve the wallet SEP-53 binding certificate…')
      const bindDigest = await pqBindDigestHex(wallet.account, info.keyId)
      const walletBindingSig = await wallet.signMessage(formatWalletPqBindText(bindDigest))

      const record: PqKeyRecord = {
        keyId: info.keyId,
        owner: wallet.account,
        networkId: CATALOG.networkId,
        deploymentEpoch: CATALOG.epoch,
        algorithm: PQ_ALGORITHM,
        publicKey,
        ...wrapped,
        walletBindingSig,
        popSig,
        registeredOnChain: false,
        createdAt: new Date().toISOString(),
      }
      await db.pqKeys.put(record)

      // Persist binding metadata to /api/v4/pq-keys when hosted backend is available.
      try {
        setBusy('Saving key binding to /api/v4/pq-keys…')
        const payloadDigest = bytesToHex(await sha256Bytes([publicKey, popSigBytes]))
        const proof = await authorize(wallet, 'register_pq_key', info.keyId, {
          api: '/api/v3/',
          deployment: CATALOG,
          payloadDigest,
        })
        const res = await fetch('/api/v4/pq-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: wallet.account,
            pqKeyId: info.keyId,
            publicKeyB64: bytesToBase64(publicKey),
            walletBindingSig,
            popSigB64: bytesToBase64(popSigBytes),
            nonceId: proof.nonceId,
            authSignature: proof.signature,
          }),
        })
        if (res.ok) {
          setNotice('ML-DSA-44 key encrypted locally and saved to /api/v4/pq-keys for the active catalog contract (inline fallback stays ready for offline verification).')
        } else {
          setNotice('ML-DSA-44 key encrypted locally (inline fallback ready; backend binding skipped).')
        }
      } catch {
        setNotice('ML-DSA-44 key encrypted locally (inline fallback ready; key binding could not be saved).')
      }

      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate ML-DSA-44 key.')
    } finally {
      seed?.fill(0)
      setBusy('')
    }
  }

  async function handleEstimateFee() {
    if (!wallet || !active) return
    if (!keyMatchesCatalog) {
      setError(mismatchMessage)
      return
    }
    setBusy('Simulating register_pq_key fee on Stellar Testnet…')
    setError('')
    try {
      const sim = await simulateRegisterPqKeyFee(
        wallet.account,
        active.publicKey,
        hexToBytes(active.popSig),
        CATALOG,
      )
      setFeeEstimate(sim.feeStroops)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not simulate register_pq_key.')
    } finally {
      setBusy('')
    }
  }

  async function handleRegisterOnChain() {
    if (!wallet || !active) return
    if (!keyMatchesCatalog) {
      setError(mismatchMessage)
      return
    }
    setBusy('Preparing on-chain registration…')
    setError('')
    setNotice('')
    try {
      const result = await submitRegisterPqKey(
        wallet,
        active.publicKey,
        hexToBytes(active.popSig),
        CATALOG,
        (msg) => setBusy(msg),
      )
      const updated: PqKeyRecord = {
        ...active,
        registeredOnChain: true,
        registerTxHash: result.txHash,
      }
      await db.pqKeys.put(updated)

      try {
        const patchDigest = bytesToHex(await sha256Bytes([textEnc(`${active.keyId}:${result.txHash}`)]))
        const proof = await authorize(wallet, 'register_pq_key', active.keyId, {
          api: '/api/v3/',
          deployment: CATALOG,
          payloadDigest: patchDigest,
        })
        const response = await fetch(`/api/v4/pq-keys/${active.keyId}/registration`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: wallet.account,
            registerTxHash: result.txHash,
            nonceId: proof.nonceId,
            authSignature: proof.signature,
          }),
        })
        if (!response.ok) throw Error('Registration sync failed.')
      } catch {
        setNotice('Registered on Testnet. The workspace could not save the registration status.')
        await refresh()
        return
      }

      setFeeEstimate(result.feeStroops)
      setNotice(
        `Registered on Testnet catalog contract ledger #${result.ledger} (fee ${result.feeStroops} stroops) and confirmed via get_pq_key readback.`,
      )
      await refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'On-chain registration failed.'
      setError(
        msg +
          ' Unfunded CAP-0073 accounts can continue using this key via the deduplicated inline fallback.',
      )
    } finally {
      setBusy('')
    }
  }

  async function handleVerifyReadback() {
    if (!active) return
    if (!keyMatchesCatalog) {
      setError(mismatchMessage)
      return
    }
    setBusy('Reading get_pq_key from Stellar Testnet…')
    setError('')
    setNotice('')
    try {
      const onChainHex = await readOnChainPqKey(active.owner, active.keyId, CATALOG)
      if (!onChainHex) {
        setNotice('Not registered on the active catalog contract yet. Eligible for inline fallback (CAP-0073).')
        return
      }
      if (onChainHex === bytesToHex(active.publicKey)) {
        if (!active.registeredOnChain) {
          await db.pqKeys.put({ ...active, registeredOnChain: true })
          await refresh()
        }
        setNotice('On-chain get_pq_key readback on the active catalog contract matches your local ML-DSA-44 public key.')
      } else {
        setError('On-chain key bytes did not match local public key.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to query on-chain PQ key.')
    } finally {
      setBusy('')
    }
  }

  async function handleSelfTest() {
    if (!active) return
    if (passphrase.length < 8) {
      setError('Enter the passphrase that protects this PQ key to run the self-test.')
      return
    }
    setBusy('Running ML-DSA-44 sign & cross-context self-test…')
    setError('')
    setNotice('')
    let seed: Uint8Array | undefined
    try {
      seed = await unwrapPqSeed(active, passphrase)
      const digest = await sha256Bytes([
        textEnc('StemProof/v4/self_test\0'),
        hexToBytes(active.keyId),
      ])
      const sig = pqSign(seed, digest, textEnc(PQ_CTX_STANDING_GRANT))
      const standingOk = pqVerify(active.publicKey, digest, sig, textEnc(PQ_CTX_STANDING_GRANT))
      const editionRejected = !pqVerify(active.publicKey, digest, sig, textEnc(PQ_CTX_EDITION))
      const privateRejected = !pqVerify(active.publicKey, digest, sig, textEnc(PQ_CTX_PRIVATE_GRANT))
      const tampered = sig.slice()
      tampered[0] = (tampered[0] ?? 0) ^ 1
      const tamperedRejected = !pqVerify(active.publicKey, digest, tampered, textEnc(PQ_CTX_STANDING_GRANT))
      setSelfTest({
        keyId: active.keyId,
        standingOk,
        editionRejected,
        privateRejected,
        tamperedRejected,
      })
      if (standingOk && editionRejected && privateRejected && tamperedRejected) {
        setNotice('Self-test passed: PQ_MATCH on standing_grant, rejected on wrong contexts and tampered bytes.')
      } else {
        setError('Self-test failed an assertion.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Self-test failed.')
    } finally {
      seed?.fill(0)
      setBusy('')
    }
  }

  async function handleExportBackup() {
    if (!targetOwner) return
    setNotice('')
    if (passphrase.length < 8) {
      setError('Enter a passphrase of at least 8 characters to export the encrypted PQ key backup.')
      return
    }
    setBusy('Encrypting PQ key backup…')
    setError('')
    try {
      const { blob, name, count } = await createPqKeyBackupFile(targetOwner, passphrase)
      downloadBlob(blob, name)
      setNotice(`Exported ${count} encrypted ML-DSA-44 key(s) to ${name}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup export failed.')
    } finally {
      setBusy('')
    }
  }

  async function handleImportBackup(file: File | undefined) {
    if (!file || !targetOwner) return
    setNotice('')
    if (passphrase.length < 8) {
      setError('Enter the backup passphrase before importing.')
      return
    }
    setBusy('Decrypting and verifying PQ key backup…')
    setError('')
    try {
      const { imported } = await importPqKeyBackupFile(file, passphrase, targetOwner)
      setNotice(`Imported ${imported} encrypted ML-DSA-44 key(s) into this browser.`)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup import failed.')
    } finally {
      setBusy('')
    }
  }

  if (!loaded) return null

  const badgeTone = !active
    ? 'neutral'
    : !keyMatchesCatalog
      ? 'fail'
      : active.registeredOnChain
        ? 'pass'
        : 'unknown'
  const short = active ? active.keyId.slice(0, 8) : ''
  const badgeText = !active
    ? compact
      ? roleLabel + ' · Manage'
      : roleLabel + ' · Ed25519 + inline fallback eligible'
    : !keyMatchesCatalog
      ? compact
        ? roleLabel + ' · Rotate ' + short
        : roleLabel + ' · other deployment · ' + short
      : active.registeredOnChain
        ? compact
          ? roleLabel + ' · ' + short
          : roleLabel + ' registered · ' + short
        : compact
          ? roleLabel + ' · Inline ' + short
          : roleLabel + ' inline fallback (unfunded CAP-0073) · ' + short

  return (
    <ActionDialog
      open={open}
      onOpenChange={next => {
        if (!next) setPassphrase('')
        setOpen(next)
      }}
      wide
      label={badgeText}
      ariaLabel={'Manage ' + roleLabel + ' post-quantum signing key'}
      triggerClassName="pq-trigger"
      title="Post-quantum signing key (CAP-87)"
      description="Hybrid Ed25519 + FIPS 204 ML-DSA-44 key stored encrypted on this device and bound to your Stellar wallet."
      icon={<StatusBadge tone={badgeTone}>{badgeText}</StatusBadge>}
      iconOnly
    >
      <div className="pq-dialog">
        <div className="pq-summary">
          <div className="pq-summary-head">
            <StatusBadge tone={badgeTone}>
              {!active
                ? 'No local ML-DSA-44 key'
                : !keyMatchesCatalog
                  ? 'Other deployment'
                  : active.registeredOnChain
                    ? 'Registered on-chain'
                    : 'Inline fallback (CAP-0073)'}
            </StatusBadge>
            <code className="sp-mono text-xs">{CATALOG.epoch}</code>
          </div>
          <div className="pq-meta-grid">
            <div className="pq-meta-cell">
              <span className="pq-label">Catalog registry contract (Testnet)</span>
              <Fingerprint label="Catalog registry contract" value={CATALOG.checkout} />
            </div>
            {active && (
              <div className="pq-meta-cell">
                <span className="pq-label">Active key ID (SHA-256)</span>
                <Fingerprint label="Active ML-DSA-44 key ID" value={active.keyId} />
              </div>
            )}
          </div>
          <p className="sp-field-hint">
            Registers on the active catalog contract ({CATALOG.checkout.slice(0, 6)}…). Studio also embeds the deduplicated public key inline in hybrid orders so offline verification works without RPC access.
          </p>
          {active?.registerTxHash && keyMatchesCatalog && (
            <a
              className="fc-btn fc-btn-secondary fc-btn-sm"
              href={testnetTxUrl(active.registerTxHash)}
              target="_blank"
              rel="noreferrer"
            >
              View registration tx <IconExternalLink size={14} />
            </a>
          )}
        </div>

        {mismatchMessage && (
          <p className="sp-alert sp-alert-fail" role="alert">
            {mismatchMessage}
          </p>
        )}

        {busy && (
          <p className="pq-status" role="status">
            <Spinner size={14} />
            <span>{busy}</span>
          </p>
        )}
        {notice && (
          <p className="sp-alert sp-alert-pass" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="sp-alert sp-alert-fail" role="alert">
            {error}
          </p>
        )}

        <div className="pq-section">
          <h4>1. Generate or rotate ML-DSA-44 key</h4>
          <div className="pq-row">
            <label className="pq-field">
              <span>PQ key passphrase</span>
              <input
                type="password"
                className="sp-input"
                placeholder="Min 8 characters"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                disabled={Boolean(busy)}
              />
            </label>
            <button
              type="button"
              className="fc-btn fc-btn-primary fc-btn-sm"
              disabled={Boolean(busy) || !canTransact}
              onClick={() => void handleGenerate()}
            >
              <IconShieldCheck size={14} />
              {active ? 'Rotate PQ key' : 'Generate ML-DSA-44 key'}
            </button>
          </div>
          <p className="sp-field-hint">
            Encrypted on this device with AES-256-GCM.
            {!canTransact ? ' Connect the matching Stellar wallet to generate or register a key.' : ''}
          </p>
        </div>

        {active && (
          <div className="pq-section">
            <h4>2. On-chain registry &amp; readback</h4>
            <div className="pq-actions">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                disabled={Boolean(busy) || !canTransact || !keyMatchesCatalog}
                onClick={() => void handleEstimateFee()}
              >
                Estimate fee
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-primary fc-btn-sm"
                disabled={Boolean(busy) || !canTransact || !keyMatchesCatalog || active.registeredOnChain}
                onClick={() => void handleRegisterOnChain()}
              >
                {keyMatchesCatalog && active.registeredOnChain ? 'Already registered' : 'Register on Testnet'}
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                disabled={Boolean(busy) || !keyMatchesCatalog}
                onClick={() => void handleVerifyReadback()}
              >
                Verify get_pq_key
              </button>
            </div>
            {feeEstimate && (
              <p className="sp-field-hint">
                Estimated register_pq_key fee: <code className="sp-mono">{feeEstimate}</code> stroops (
                {(Number(feeEstimate) / 10_000_000).toFixed(7)} XLM)
              </p>
            )}
          </div>
        )}

        {active && (
          <div className="pq-section">
            <h4>3. Sign &amp; verify self-test (WASM FIPS 204)</h4>
            <div className="pq-actions">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                disabled={Boolean(busy)}
                onClick={() => void handleSelfTest()}
              >
                Run ML-DSA-44 self-test
              </button>
            </div>
            {selfTest && (
              <div className="pq-test-grid" role="status" aria-label="ML-DSA-44 self-test results">
                <div className="pq-test-row">
                  <span>Context: StemProof/v4/standing_grant</span>
                  <StatusBadge tone={selfTest.standingOk ? 'pass' : 'fail'}>
                    {selfTest.standingOk ? 'PQ_MATCH' : 'PQ_MISMATCH'}
                  </StatusBadge>
                </div>
                <div className="pq-test-row">
                  <span>Cross-context: StemProof/v4/edition</span>
                  <StatusBadge tone={selfTest.editionRejected ? 'pass' : 'fail'}>
                    {selfTest.editionRejected ? 'Rejected' : 'Accepted (error)'}
                  </StatusBadge>
                </div>
                <div className="pq-test-row">
                  <span>Cross-context: StemProof/v4/private_grant</span>
                  <StatusBadge tone={selfTest.privateRejected ? 'pass' : 'fail'}>
                    {selfTest.privateRejected ? 'Rejected' : 'Accepted (error)'}
                  </StatusBadge>
                </div>
                <div className="pq-test-row">
                  <span>Tampered signature byte</span>
                  <StatusBadge tone={selfTest.tamperedRejected ? 'pass' : 'fail'}>
                    {selfTest.tamperedRejected ? 'Rejected' : 'Accepted (error)'}
                  </StatusBadge>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="pq-section">
          <h4>{active ? 4 : 2}. Encrypted backup (.stemproof-pq)</h4>
          <div className="pq-actions">
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={Boolean(busy) || !active}
              onClick={() => void handleExportBackup()}
            >
              <IconDownload size={14} /> Export encrypted backup
            </button>
            <label className="fc-btn fc-btn-secondary fc-btn-sm pq-file-label">
              <IconUpload size={14} /> Import backup
              <input
                type="file"
                accept=".stemproof-pq,.json"
                disabled={Boolean(busy) || !targetOwner}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  void handleImportBackup(file)
                }}
              />
            </label>
          </div>
          <p className="sp-field-hint">
            Uses AES-256-GCM with PBKDF2-HMAC-SHA256 (310,000 iterations). Imports reject wrong-wallet files and bad passphrases.
          </p>
        </div>

        {keys.length > 1 && (
          <div className="pq-section">
            <h4>Key history ({keys.length})</h4>
            <ul className="pq-history">
              {keys.map((k, idx) => {
                const matchesCatalog = k.networkId === CATALOG.networkId && k.deploymentEpoch === CATALOG.epoch
                return (
                  <li key={k.keyId}>
                    <code className="sp-mono">
                      {idx === 0 ? 'Active · ' : 'Rotated · '}
                      {k.keyId.slice(0, 16)}…
                    </code>
                    <StatusBadge tone={!matchesCatalog ? 'unknown' : k.registeredOnChain ? 'pass' : 'unknown'}>
                      {!matchesCatalog ? 'Other deployment' : k.registeredOnChain ? 'On-chain' : 'Inline'}
                    </StatusBadge>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </ActionDialog>
  )
}
