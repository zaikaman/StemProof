import { useState, type FormEvent } from 'react'
import { GridTick, IconFile, SoundField } from '@stemproof/ui'
import { validatePolicy } from '@stemproof/generated/stemproof.js'
import { resolveProfile, type Policy } from '@stemproof/stellar'
import { PolicyEnroll, type TrustBundle } from './PolicyEnroll'

async function read(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size || file.size > 131_072) {
    throw Error('Select both trust files, up to 128 KiB each.')
  }
  return new Uint8Array(await file.arrayBuffer())
}

export function TrustSetup({ onOpen }: { onOpen: (trust: TrustBundle) => void }) {
  const [tab, setTab] = useState<'open' | 'enroll'>('open')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [policyName, setPolicyName] = useState('')
  const [validatorsName, setValidatorsName] = useState('')

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const data = new FormData(event.currentTarget)
    try {
      const [bytes, validators] = await Promise.all([read(data.get('policy')), read(data.get('validators'))])
      validatePolicy(bytes, validators)
      const policy: Policy = JSON.parse(new TextDecoder().decode(bytes))
      const network = resolveProfile(policy.epoch)
      if (
        policy.checkout !== network.checkout ||
        policy.networkPassphrase !== network.networkPassphrase ||
        policy.deploymentWasmHash !== network.deploymentWasmHash ||
        policy.nativeSac !== network.nativeSac ||
        policy.firstLedger < network.firstLedger
      ) {
        throw Error('This policy does not match the enrolled testnet deployment.')
      }
      onOpen({ bytes, validators, policy })
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Invalid policy or mismatched validator snapshot. Check the independent originals.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="section-top">
          <div>
            <h2>{tab === 'open' ? 'Open a testnet workspace' : 'Enroll a new testnet policy'}</h2>
            <p className="section-lead">
              {tab === 'open'
                ? 'Load independently reviewed trust files for Stellar testnet.'
                : 'Bind the Protocol 30 contract, validator snapshot, and collaborator roster.'}
            </p>
          </div>
          <div className="fc-segmented" role="group" aria-label="Trust setup method">
            <button type="button" aria-pressed={tab === 'open'} onClick={() => setTab('open')}>
              Open existing workspace
            </button>
            <button type="button" aria-pressed={tab === 'enroll'} onClick={() => setTab('enroll')}>
              Enroll a new testnet policy
            </button>
          </div>
        </div>
      </div>

      {tab === 'open' ? (
        <div className="fc-band">
          <form onSubmit={(e) => void load(e)}>
            <fieldset disabled={busy} className="fieldset-reset">
              <div className="fc-console">
                <div className="trust-console-rows">
                  <label className="trust-console-row">
                    <div className="trust-file-meta">
                      <strong>Reviewed policy</strong>
                      <span>{policyName ? <bdi className="sp-mono">{policyName}</bdi> : 'policy.json'}</span>
                    </div>
                    <input
                      name="policy"
                      type="file"
                      required
                      accept=".json"
                      className="sr-only-file"
                      onChange={(e) => setPolicyName(e.target.files?.[0]?.name ?? '')}
                    />
                    <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                      <IconFile size={13} />
                      <span>{policyName ? 'Replace' : 'Browse'}</span>
                    </span>
                  </label>

                  <label className="trust-console-row">
                    <div className="trust-file-meta">
                      <strong>Validator snapshot</strong>
                      <span>{validatorsName ? <bdi className="sp-mono">{validatorsName}</bdi> : 'validators.toml'}</span>
                    </div>
                    <input
                      name="validators"
                      type="file"
                      required
                      accept=".toml"
                      className="sr-only-file"
                      onChange={(e) => setValidatorsName(e.target.files?.[0]?.name ?? '')}
                    />
                    <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                      <IconFile size={13} />
                      <span>{validatorsName ? 'Replace' : 'Browse'}</span>
                    </span>
                  </label>
                </div>

                <div className="console-footer-bar">
                  <span className="sp-field-hint">Validated locally in WASM before workspace entry.</span>
                  <button type="submit" className="fc-btn fc-btn-primary">
                    Check trust files
                  </button>
                </div>
              </div>
            </fieldset>
          </form>
          {error && (
            <p role="alert" className="sp-alert sp-alert-fail mt-3">
              {error}
            </p>
          )}
        </div>
      ) : (
        <PolicyEnroll onOpen={onOpen} />
      )}
      {tab === 'open' && <SoundField scene="studio" />}
    </>
  )
}
