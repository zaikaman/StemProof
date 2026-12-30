import { useCallback, useEffect, useRef, useState } from 'react'
import {
  runLiveTestnetCheck,
  type LiveCheckResult,
  type LiveCheckStage,
} from '@stemproof/demo-fixtures'
import {
  Fingerprint,
  IconExternalLink,
  IconRefresh,
  IconX,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import { amount } from './Payments'

export const LIVE_CHECK_COOLDOWN_MS = 60_000
const COOLDOWN_STORAGE_KEY = 'stemproof.liveTestnetCheckUntil'
let memoryCooldownUntil = 0

const stageLabels: Record<LiveCheckStage, string> = {
  'creating-key': 'Creating disposable Testnet key in memory…',
  funding: 'Funding disposable account via Friendbot…',
  simulating: 'Simulating atomic checkout_v4 on Stellar Testnet…',
  signing: 'Signing transaction in memory…',
  broadcasting: 'Submitting atomic checkout to Stellar Testnet…',
  confirming: 'Waiting for ledger confirmation and verifying payouts…',
}

function readCooldownUntil(): number {
  try {
    const raw = localStorage.getItem(COOLDOWN_STORAGE_KEY)
    const parsed = raw ? Number(raw) : 0
    if (Number.isFinite(parsed) && parsed > memoryCooldownUntil) return parsed
  } catch {
    // Fall back to in-memory cooldown when storage is unavailable.
  }
  return memoryCooldownUntil
}

function writeCooldownUntil(until: number): number {
  memoryCooldownUntil = Math.max(memoryCooldownUntil, until)
  try {
    localStorage.setItem(COOLDOWN_STORAGE_KEY, String(memoryCooldownUntil))
  } catch {
    // Keep the in-memory cooldown when storage is unavailable.
  }
  return memoryCooldownUntil
}

function remainingSeconds(until: number, now = Date.now()): number {
  return until > now ? Math.ceil((until - now) / 1000) : 0
}

export interface LiveTestnetCheckState {
  available: boolean
  running: boolean
  stage: LiveCheckStage | null
  cooldownSeconds: number
  result: LiveCheckResult | null
  error: { message: string; txHash?: string; explorerUrl?: string } | null
  run: () => void
  dismiss: () => void
}

export function useLiveTestnetCheck(): LiveTestnetCheckState {
  const available = typeof runLiveTestnetCheck === 'function'
  const [running, setRunning] = useState(false)
  const [stage, setStage] = useState<LiveCheckStage | null>(null)
  const [result, setResult] = useState<LiveCheckResult | null>(null)
  const [error, setError] = useState<LiveTestnetCheckState['error']>(null)
  const [cooldownUntil, setCooldownUntil] = useState<number>(() => readCooldownUntil())
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(() =>
    remainingSeconds(readCooldownUntil()),
  )
  const inFlightRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const update = () => {
      const next = remainingSeconds(cooldownUntil)
      setCooldownSeconds(next)
      return next
    }
    if (update() <= 0) return
    const timer = setInterval(() => {
      if (update() <= 0) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownUntil])

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  const run = useCallback(() => {
    if (!runLiveTestnetCheck || inFlightRef.current) return
    const latestUntil = readCooldownUntil()
    const wait = remainingSeconds(latestUntil)
    if (wait > 0) {
      setCooldownUntil(latestUntil)
      setCooldownSeconds(wait)
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError({
        message: 'You appear to be offline. The historical Testnet replay above still works offline.',
      })
      return
    }

    inFlightRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    const nextUntil = writeCooldownUntil(Date.now() + LIVE_CHECK_COOLDOWN_MS)
    setCooldownUntil(nextUntil)
    setCooldownSeconds(remainingSeconds(nextUntil))
    setRunning(true)
    setStage('creating-key')
    setError(null)
    setResult(null)

    void runLiveTestnetCheck({
      signal: controller.signal,
      onProgress: (nextStage) => {
        if (!controller.signal.aborted) setStage(nextStage)
      },
    })
      .then((confirmed) => {
        if (controller.signal.aborted) return
        setResult(confirmed)
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return
        const record = caught as { message?: unknown; txHash?: unknown; explorerUrl?: unknown }
        setError({
          message:
            typeof record?.message === 'string' && record.message
              ? record.message
              : 'Live Testnet check failed. The instant replay above still works.',
          ...(typeof record?.txHash === 'string' && typeof record?.explorerUrl === 'string'
            ? { txHash: record.txHash, explorerUrl: record.explorerUrl }
            : {}),
        })
      })
      .finally(() => {
        inFlightRef.current = false
        if (abortRef.current === controller) abortRef.current = null
        if (!controller.signal.aborted) {
          setRunning(false)
          setStage(null)
        }
      })
  }, [])

  const dismiss = useCallback(() => {
    setResult(null)
    setError(null)
  }, [])

  return { available, running, stage, cooldownSeconds, result, error, run, dismiss }
}

export function LiveTestnetCheckButton({ live }: { live: LiveTestnetCheckState }) {
  if (!live.available) return null
  const disabled = live.running || live.cooldownSeconds > 0
  return (
    <button
      type="button"
      className="fc-btn fc-btn-secondary fc-btn-sm"
      disabled={disabled}
      onClick={live.run}
    >
      {live.running ? <Spinner size={13} /> : <IconRefresh size={13} />}
      {live.running
        ? 'Running Testnet check…'
        : live.cooldownSeconds > 0
          ? `Wait ${live.cooldownSeconds}s to run again`
          : 'Run fresh Testnet check'}
    </button>
  )
}

export function LiveTestnetCheckPanel({ live }: { live: LiveTestnetCheckState }) {
  if (!live.running && !live.result && !live.error) return null

  if (live.running) {
    return (
      <section className="demo-live" aria-label="Live Testnet check">
        <div className="demo-live-status" role="status" aria-live="polite">
          <Spinner size={15} />
          <div>
            <strong>{live.stage ? stageLabels[live.stage] : 'Running live Testnet check…'}</strong>
            <p className="m-0 room-note">
              Disposable in-memory burner keypair funded by Friendbot. No wallet or extension required.
            </p>
          </div>
        </div>
      </section>
    )
  }

  if (live.error) {
    return (
      <div role="alert" className="sp-alert sp-alert-fail demo-live-alert">
        <div className="demo-live-alert-body">
          <span>{live.error.message}</span>
          {live.error.explorerUrl && live.error.txHash && (
            <div className="demo-live-alert-links">
              <Fingerprint label="Submitted transaction hash" value={live.error.txHash} />
              <a
                className="fc-btn fc-btn-secondary fc-btn-sm"
                href={live.error.explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                View on Stellar Expert
                <IconExternalLink size={12} />
              </a>
            </div>
          )}
        </div>
        <button
          type="button"
          className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
          aria-label="Dismiss live check error"
          onClick={live.dismiss}
        >
          <IconX size={14} />
        </button>
      </div>
    )
  }

  const res = live.result!
  return (
    <section className="demo-live" aria-label="Live Testnet checkout receipt">
      <div className="demo-live-head">
        <div className="demo-live-title">
          <StatusBadge tone="pass">Live Testnet</StatusBadge>
          <strong>Fresh atomic checkout confirmed</strong>
        </div>
        <a
          className="fc-btn fc-btn-primary fc-btn-sm demo-live-expert"
          href={res.explorerUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          View on Stellar Expert
          <IconExternalLink size={12} />
        </a>
        <button
          type="button"
          className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm demo-live-dismiss"
          aria-label="Dismiss live check result"
          onClick={live.dismiss}
        >
          <IconX size={14} />
        </button>
      </div>

      <p className="demo-live-summary numeric" role="status">
        <span>Ledger {res.ledger}</span>
        <span>
          {amount(res.totalStroops)} across {res.transfers.length} payouts
        </span>
        <span>Fee {amount(res.feeStroops)}</span>
      </p>

      <div className="overflow-x-auto">
        <table className="sp-table demo-live-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Payout destination</th>
              <th className="col-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {res.transfers.map((transfer) => (
              <tr key={transfer.slot}>
                <td>
                  <strong>{transfer.label}</strong>
                </td>
                <td>
                  <Fingerprint label={transfer.label + ' live payout'} value={transfer.payee} />
                </td>
                <td className="numeric col-num">{amount(transfer.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="demo-live-meta">
        <div>
          <dt>Transaction</dt>
          <dd>
            <Fingerprint label="Live transaction hash" value={res.txHash} />
          </dd>
        </div>
        <div>
          <dt>Disposable payer</dt>
          <dd>
            <Fingerprint label="Disposable Testnet burner" value={res.payer} />
          </dd>
        </div>
        <div>
          <dt>Checkout contract</dt>
          <dd className="demo-live-contract">
            <Fingerprint label="Checkout contract" value={res.checkout} />
            <a
              className="demo-link demo-live-contract-link"
              href={res.contractUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Lab
              <IconExternalLink size={12} />
            </a>
          </dd>
        </div>
      </dl>

      <p className="m-0 room-note demo-live-note">
        Funded by Friendbot with a disposable in-memory keypair discarded after signing. Test XLM has
        no cash value. The instant Dec 29 replay above remains the default.
      </p>
    </section>
  )
}
