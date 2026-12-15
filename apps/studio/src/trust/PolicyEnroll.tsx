import { fields, read, readFile } from '../offers/wire'
import { validPayout } from '@stemproof/generated/stemproof.js'
import { reviewKit } from '@stemproof/ui'
import { useContext } from 'react'
import { ShareContext } from '../shareContext'
import { useEffect, useState, type FormEvent } from 'react'
import { validatePolicy } from '@stemproof/generated/stemproof.js'
import {
  Dialog,
  Fingerprint,
  GridTick,
  IconExternalLink,
  IconInfo,
  IconPlus,
  IconX,
  SleevePrint,
  StatusBadge,
} from '@stemproof/ui'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import defaultValidatorsToml from '../../../../fixtures/trust/validators.toml?raw'
import { testnetContractUrl, type Policy } from '@stemproof/stellar'
import { randomId } from '../orders/project'

export interface TrustBundle {
  managed?: import('@stemproof/ui').Managed
  policy: Policy
  bytes: Uint8Array
  validators: Uint8Array
}

interface SignerDraft {
  id: string
  participantId: string
  role: 'musician' | 'editor'
  displayLabel: string
  publicKey: string
  confirmed?: boolean
  payout: string
}

const encoder = new TextEncoder()

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function downloadBytes(name: string, type: string, data: Uint8Array) {
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const url = URL.createObjectURL(new Blob([copy], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

function initialSigners(): SignerDraft[] {
  return [
    {
      id: 's1',
      participantId: randomId(),
      role: 'musician',
      displayLabel: 'Drums musician',
      publicKey: '',
      payout: '',
    },
    {
      id: 's2',
      participantId: randomId(),
      role: 'musician',
      displayLabel: 'Bass musician',
      publicKey: '',
      payout: '',
    },
    {
      id: 's3',
      participantId: randomId(),
      role: 'musician',
      displayLabel: 'Keys musician',
      publicKey: '',
      payout: '',
    },
    {
      id: 's4',
      participantId: randomId(),
      role: 'editor',
      displayLabel: 'Authorized editor',
      publicKey: '',
      payout: '',
    },
  ]
}

export function PolicyEnroll({
  onOpen,
  reviewer = false,
}: {
  reviewer?: boolean
  onOpen: (trust: TrustBundle) => void
}) {
  const share = useContext(ShareContext)
  const [useDefaultValidators, setUseDefaultValidators] = useState(true)
  const [customValidators, setCustomValidators] = useState<Uint8Array | null>(null)
  const [customValidatorsName, setCustomValidatorsName] = useState('')
  const [validatorHash, setValidatorHash] = useState('')
  const [firstLedger, setFirstLedger] = useState(String(TESTNET.firstLedger))
  const [lastLedger, setLastLedger] = useState(String(TESTNET.firstLedger + 500_000))
  const [signers, setSigners] = useState<SignerDraft[]>(initialSigners)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checkedDeployment, checkDeployment] = useState(false)
  const approved = checkedDeployment && !!validatorHash && signers.every((row) => row.confirmed)
  const [built, setBuilt] = useState<TrustBundle | null>(null)
  const [showDeployment, setShowDeployment] = useState(false)

  const validatorBytes = useDefaultValidators ? encoder.encode(defaultValidatorsToml) : customValidators

  useEffect(() => {
    let active = true
    if (!validatorBytes) {
      setValidatorHash('')
      return
    }
    setValidatorHash('')
    void sha256Hex(validatorBytes)
      .then((hash) => {
        if (active) setValidatorHash(hash)
      })
      .catch(() => {
        if (active) setError('Cannot check the validator hash. Use a browser with Web Crypto.')
      })
    return () => {
      active = false
    }
  }, [useDefaultValidators, customValidators])

  async function importPublic(file: File, id: string) {
    setBusy(true)
    setError('')
    try {
      const data = read(await readFile(file)) as { schema: string; publicKey: string; payout: string }
      fields(data, ['schema', 'publicKey', 'payout'])
      if (
        data.schema !== 'stemproof/musician-public/1' ||
        typeof data.publicKey !== 'string' ||
        !/^[a-f0-9]{64}$/.test(data.publicKey) ||
        typeof data.payout !== 'string' ||
        !validPayout(data.payout)
      )
        throw Error()
      updateSigner(id, { publicKey: data.publicKey, payout: data.payout })
    } catch {
      setError('Choose the musician’s public details file. Ask them to keep encrypted key files private.')
    } finally {
      setBusy(false)
    }
  }

  function updateSigner(id: string, patch: Partial<SignerDraft>) {
    setBuilt(null)
    setSigners((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch, confirmed: patch.confirmed ?? false } : row)),
    )
  }

  function addSigner(role: 'musician' | 'editor') {
    setBuilt(null)
    setSigners((prev) => [
      ...prev,
      {
        id: 's-' + Math.random().toString(36).slice(2, 8),
        participantId: randomId(),
        role,
        displayLabel: role === 'musician' ? 'Additional musician' : 'Additional editor',
        publicKey: '',
        payout: '',
      },
    ])
  }

  function removeSigner(id: string) {
    setBuilt(null)
    setSigners((prev) => prev.filter((row) => row.id !== id))
  }

  async function handleValidatorFile(file: File | undefined) {
    setBuilt(null)
    setError('')
    checkDeployment(false)
    setCustomValidators(null)
    setCustomValidatorsName('')
    if (!file) return
    if (!file.size || file.size > 131_072) {
      setError('Select a validator TOML file up to 128 KiB.')
      return
    }
    setBusy(true)
    try {
      setCustomValidators(new Uint8Array(await file.arrayBuffer()))
      setCustomValidatorsName(file.name)
      setUseDefaultValidators(false)
    } catch {
      setError('Cannot read the validator snapshot. Choose the original TOML again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleEnroll(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBuilt(null)
    setBusy(true)
    try {
      if (!approved) throw new Error('Confirm deployment and all signer details independently.')
      if (!validatorBytes) throw new Error('Choose a validator snapshot TOML file.')
      const first = Number(firstLedger)
      const last = Number(lastLedger)
      if (!Number.isInteger(first) || first < TESTNET.firstLedger) {
        throw new Error(`First ledger must be at least ${TESTNET.firstLedger}.`)
      }
      if (!Number.isInteger(last) || last < first) {
        throw new Error('Last ledger must be >= first ledger.')
      }
      if (
        signers.filter((row) => row.role === 'musician').length < 3 ||
        !signers.some((row) => row.role === 'editor')
      ) {
        throw new Error('Enroll at least 3 musicians and 1 editor.')
      }
      const mappedSigners = signers.map((s) => {
        const displayLabel = s.displayLabel.trim()
        const publicKey = s.publicKey.trim().toLowerCase()
        const payout = s.payout.trim()
        if (!displayLabel) throw new Error('Every collaborator needs a label.')
        if (!/^[a-f0-9]{64}$/.test(publicKey)) {
          throw new Error(`Invalid 64-hex Ed25519 key for ${displayLabel}.`)
        }
        if (s.role === 'musician' && !/^G[A-Z2-7]{55}$/.test(payout)) {
          throw new Error(`Invalid Stellar G address for ${displayLabel}.`)
        }
        return s.role === 'musician'
          ? {
              participantId: s.participantId,
              role: 'musician' as const,
              publicKey,
              displayLabel,
              payout,
            }
          : {
              participantId: s.participantId,
              role: 'editor' as const,
              publicKey,
              displayLabel,
            }
      })

      const sha = await sha256Hex(validatorBytes)
      if (sha !== validatorHash) throw new Error('Recheck the validator snapshot before enrolling.')
      const policy: Policy = {
        schema: 'stemproof/policy/1',
        policyId: randomId(),
        issuedAt: String(Math.floor(Date.now() / 1000)),
        networkPassphrase: TESTNET.networkPassphrase,
        epoch: TESTNET.epoch,
        firstLedger: first,
        lastLedger: last,
        protocol: TESTNET.protocol,
        nativeSac: TESTNET.nativeSac,
        checkout: TESTNET.checkout,
        deploymentWasmHash: TESTNET.deploymentWasmHash,
        validatorFileSha256: sha,
        signers: mappedSigners,
      }
      const policyBytes = encoder.encode(JSON.stringify(policy, null, 2))
      validatePolicy(policyBytes, validatorBytes)
      setBuilt({ policy, bytes: policyBytes, validators: validatorBytes })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check deployment, validators, and keys.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void handleEnroll(e)} aria-label="Enroll a new testnet policy">
      <fieldset disabled={busy} className="fieldset-reset">
        <div className="fc-band fc-band-tight">
          <div className="deployment-head">
            <div className="flex items-center gap-3 flex-wrap">
              <SleevePrint id={TESTNET.deploymentWasmHash} />
              <div>
                <h3>Testnet deployment</h3>
                <span className="sp-field-hint sp-mono">
                  Checkout {TESTNET.checkout.slice(0, 8)}…{TESTNET.checkout.slice(-6)}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge tone="info">{TESTNET.epoch}</StatusBadge>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setShowDeployment(true)}
              >
                <IconInfo size={13} />
                <span>Deployment details</span>
              </button>
            </div>
          </div>
          <Dialog.Root open={showDeployment} onOpenChange={setShowDeployment}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector inspector-wide" aria-label="Testnet deployment">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Testnet deployment</Dialog.Title>
                    <Dialog.Description>{TESTNET.epoch}</Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <dl className="kv-grid mt-4">
                  <dt>Checkout contract</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <Fingerprint label="Checkout contract" value={TESTNET.checkout} />
                    {import.meta.env.STEMPROOF_SITE && (
                      <a
                        className="sp-explorer-link"
                        href={testnetContractUrl(TESTNET.checkout)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Stellar Lab <IconExternalLink size={12} />
                      </a>
                    )}
                  </dd>
                  <dt>Native XLM SAC</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <Fingerprint label="Native SAC" value={TESTNET.nativeSac} />
                    {import.meta.env.STEMPROOF_SITE && (
                      <a
                        className="sp-explorer-link"
                        href={testnetContractUrl(TESTNET.nativeSac)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Stellar Lab <IconExternalLink size={12} />
                      </a>
                    )}
                  </dd>
                  <dt>WASM hash</dt>
                  <dd>
                    <Fingerprint label="Deployment WASM hash" value={TESTNET.deploymentWasmHash} />
                  </dd>
                </dl>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>

        <div className="fc-band">
          <GridTick className="fc-tick-bl" />
          <GridTick className="fc-tick-br" />
          <div className="block-head">
            <h3>1. Validators &amp; ledgers</h3>
            <div className="fc-segmented" role="group" aria-label="Validator snapshot source">
              <button
                type="button"
                aria-pressed={useDefaultValidators}
                onClick={() => {
                  setUseDefaultValidators(true)
                  checkDeployment(false)
                  setBuilt(null)
                }}
              >
                Official SDF testnet
              </button>
              <button
                type="button"
                aria-pressed={!useDefaultValidators}
                onClick={() => {
                  setUseDefaultValidators(false)
                  checkDeployment(false)
                  setBuilt(null)
                }}
              >
                Custom TOML
              </button>
            </div>
          </div>

          {!useDefaultValidators && (
            <label className="sp-field mt-3">
              Validator TOML file
              <input
                type="file"
                accept=".toml,text/plain"
                className="sp-input"
                onChange={(e) => void handleValidatorFile(e.target.files?.[0])}
              />
              {customValidatorsName && <span className="sp-field-hint">{customValidatorsName}</span>}
            </label>
          )}

          {validatorHash && (
            <div className="validator-hash-row">
              <span>Validator SHA-256</span>
              <Fingerprint label="Validator snapshot SHA-256" value={validatorHash} />
            </div>
          )}

          <div className="grid-2 mt-3">
            <label className="sp-field">
              First ledger
              <input
                type="number"
                className="sp-input sp-input-mono"
                min={TESTNET.firstLedger}
                required
                value={firstLedger}
                onChange={(e) => {
                  setFirstLedger(e.target.value)
                  checkDeployment(false)
                  setBuilt(null)
                }}
              />
            </label>
            <label className="sp-field">
              Last ledger
              <input
                type="number"
                className="sp-input sp-input-mono"
                min={TESTNET.firstLedger}
                required
                value={lastLedger}
                onChange={(e) => {
                  setLastLedger(e.target.value)
                  checkDeployment(false)
                  setBuilt(null)
                }}
              />
            </label>
          </div>
        </div>

        <div className="fc-band">
          <div className="block-head">
            <h3>2. Collaborator roster</h3>
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => addSigner('musician')}
              >
                <IconPlus size={13} />
                <span>Musician</span>
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => addSigner('editor')}
              >
                <IconPlus size={13} />
                <span>Editor</span>
              </button>
            </div>
          </div>

          <p className="section-lead mt-2">
            An independent reviewer must check each entry. Label team-controlled roles. Never copy identities
            from an offer or WAV.
          </p>
          <div className="roster-list">
            {signers.map((row, idx) => (
              <div key={row.id} className="roster-row">
                <div className="roster-row-top">
                  <span className="roster-index">#{idx + 1}</span>
                  <select
                    aria-label={`Signer ${idx + 1} role`}
                    className="sp-select roster-role"
                    value={row.role}
                    onChange={(e) => updateSigner(row.id, { role: e.target.value as 'musician' | 'editor' })}
                  >
                    <option value="musician">Musician</option>
                    <option value="editor">Editor</option>
                  </select>
                  <input
                    aria-label={`Signer ${idx + 1} label`}
                    className="sp-input roster-label-input"
                    required
                    maxLength={120}
                    placeholder="Display name"
                    value={row.displayLabel}
                    onChange={(e) => updateSigner(row.id, { displayLabel: e.target.value })}
                  />
                  {signers.length > 4 && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      aria-label={`Remove ${row.displayLabel || 'signer'}`}
                      onClick={() => removeSigner(row.id)}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {row.role === 'musician' && (
                  <label className="fc-btn fc-btn-secondary fc-btn-sm relative my-3">
                    Import public details
                    <input
                      type="file"
                      aria-label={`Signer ${idx + 1} public details`}
                      className="sr-only-file"
                      accept=".json"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (file) void importPublic(file, row.id)
                      }}
                    />
                  </label>
                )}
                <div className="roster-fields">
                  <label className="sp-field">
                    Ed25519 public key (64 hex)
                    <input
                      aria-label={`Signer ${idx + 1} public key`}
                      className="sp-input sp-input-mono"
                      required
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="64 lowercase hex characters"
                      value={row.publicKey}
                      onChange={(e) => updateSigner(row.id, { publicKey: e.target.value })}
                    />
                  </label>
                  {row.role === 'musician' && (
                    <label className="sp-field">
                      Stellar payout address (G...)
                      <input
                        aria-label={`Signer ${idx + 1} payout`}
                        className="sp-input sp-input-mono"
                        required
                        spellCheck={false}
                        autoComplete="off"
                        placeholder="G..."
                        value={row.payout}
                        onChange={(e) => updateSigner(row.id, { payout: e.target.value })}
                      />
                    </label>
                  )}
                </div>
                <label className="consent-check mt-3">
                  <input
                    type="checkbox"
                    checked={!!row.confirmed}
                    required
                    aria-label={'Confirmed signer ' + (idx + 1) + ' independently'}
                    onChange={(e) => updateSigner(row.id, { confirmed: e.target.checked })}
                  />
                  <span>
                    I confirmed this role, full public key and any payout with the owner over a separate
                    channel.
                  </span>
                </label>
              </div>
            ))}
          </div>
          <label className="consent-check mt-4">
            <input
              type="checkbox"
              required
              disabled={!validatorHash}
              checked={checkedDeployment}
              onChange={(e) => {
                checkDeployment(e.target.checked)
                setBuilt(null)
              }}
            />
            <span>I independently verified the deployment, epoch, ledger range and validator hash.</span>
          </label>
          <div className="flex justify-end mt-4">
            <button type="submit" disabled={!approved} className="fc-btn fc-btn-primary">
              Validate &amp; generate policy
            </button>
          </div>

          {error && (
            <p role="alert" className="sp-alert sp-alert-fail mt-3">
              {error}
            </p>
          )}

          {built && (
            <div className="sp-card sp-alert-pass mt-4">
              <div className="enrollment-ready-head">
                <div>
                  <strong>Policy verified locally</strong>
                  <p className="sp-field-hint mt-1">
                    Policy ID <Fingerprint label="Policy ID" value={built.policy.policyId} /> ·{' '}
                    {built.policy.signers.length} signers
                  </p>
                </div>
                <button type="button" className="fc-btn fc-btn-primary" onClick={() => onOpen(built)}>
                  {reviewer ? 'Review and send team file' : 'Open this workspace'}
                </button>
              </div>
              {!reviewer && (
                <div className="flex flex-wrap gap-2 mt-3">
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary fc-btn-sm"
                    onClick={() =>
                      downloadBytes(
                        'team.spteam',
                        'application/octet-stream',
                        reviewKit(built.bytes, built.validators),
                      )
                    }
                  >
                    Download team setup file
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => downloadBytes('policy.json', 'application/json', built.bytes)}
                  >
                    Download policy.json
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => downloadBytes('validators.toml', 'text/plain', built.validators)}
                  >
                    Download validators.toml
                  </button>
                  {share && (
                    <>
                      {(['policy', 'validators'] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          className="sp-link-btn"
                          onClick={() =>
                            share({ kind, read: () => (kind === 'policy' ? built.bytes : built.validators) })
                          }
                        >
                          Share {kind}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </fieldset>
    </form>
  )
}
