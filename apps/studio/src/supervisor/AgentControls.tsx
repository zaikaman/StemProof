import { useCallback, useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  Dialog,
  IconAlert,
  IconPause,
  IconPlay,
  IconRefresh,
  IconShieldCheck,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { db } from '../orders/db'
import { formatAssetAmount, parseAssetAmount } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'
import { autoSyncAgentSession } from '../workspace/smartAccountSync'
import { hasDelegateKey } from '../../../../packages/stellar/src/delegateKeystore'
import { saveManualReview, type ManualReviewHandoff } from './manualReview'
import {
  AgentHttpError,
  fetchAgentBudget,
  fetchAgentProcurements,
  HumanApprovalRequiredError,
  loadAgentSessions,
  pauseAgentDelegate,
  QuarantinedDeliverableError,
  resolveAssetSymbol,
  saveAgentSession,
  setAgentSessionActive,
  submitQuarantineDecision,
  verifyProcurementReceipt,
  type AgentFetch,
  type EscalationReason,
  type ProcurementRecord,
  type ReviewFinding,
} from './agentClient'

const RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

const REASON_LABELS: Record<EscalationReason, string> = {
  private_offer: 'Private negotiated offer',
  rights_escalation: 'Rights escalation requested',
  rights_mask_mismatch: 'Required rights mask mismatch',
  over_per_order_cap: 'Exceeds per-order spend limit',
  over_cumulative_cap: 'Exceeds remaining campaign cap',
  delegate_expired: 'Delegate grant expired',
  delegate_revoked: 'Delegate grant revoked',
  delegate_paused: 'Delegate paused by operator',
  account_inactive: 'Campaign smart account inactive',
}

function stateTone(state: ProcurementRecord['state']): 'pass' | 'fail' | 'warn' | 'neutral' {
  if (state === 'approved') return 'pass'
  if (state === 'quarantined' || state === 'refused') return 'fail'
  if (state === 'awaiting_human' || state === 'challenged' || state === 'verifying') return 'warn'
  return 'neutral'
}

const DISPLAY_STEM_NAMES: Record<string, string> = {
  'v4sa-drums-1': 'Lantern Steps',
  'v4sa-bass-1': 'Silk Bridge',
  'v4sa-keys-1': 'Bamboo Mist',
  'catalog-drums-1': 'Lantern Steps',
  'catalog-bass-1': 'Silk Bridge',
  'catalog-keys-1': 'Bamboo Mist',
}

function displayStemName(stemId: string | null, fallbackId: string): string {
  if (!stemId) return fallbackId.slice(0, 8)
  return DISPLAY_STEM_NAMES[stemId] ?? stemId.replace(/\s*\(v4-sa\)\s*$/i, '')
}

function stateLabel(state: ProcurementRecord['state']): string {
  switch (state) {
    case 'approved':
      return 'Approved · Exit 0'
    case 'quarantined':
      return 'Quarantined'
    case 'awaiting_human':
      return 'Human approval'
    case 'challenged':
      return '402 Challenged'
    case 'settled':
      return 'Settled'
    case 'verifying':
      return 'Verifying'
    case 'refused':
      return 'Refused'
  }
}

function formatRights(mask: number): string {
  if (mask === 0) return 'Any granted flags'
  const active = RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, label]) => label)
  return active.length > 0 ? active.join(', ') : `Mask ${mask}`
}

function extractFindings(record: ProcurementRecord): ReviewFinding[] {
  const report = record.verificationReport
  if (!report || typeof report !== 'object') return []
  const checks = Array.isArray(report.checks)
    ? report.checks
    : Array.isArray(report.findings)
      ? report.findings
      : []
  return checks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      ...(typeof item.check === 'string' ? { check: item.check } : {}),
      ...(typeof item.code === 'string' ? { code: item.code } : {}),
      ...(typeof item.status === 'string' ? { status: item.status } : {}),
      ...(typeof item.detail === 'string' ? { detail: item.detail } : {}),
      ...(typeof item.message === 'string' ? { message: item.message } : {}),
    }))
}

export interface AgentControlsProps {
  onActiveSessionChange?: ((session: AgentSessionRecord | undefined) => void) | undefined
  onAssetSymbolChange?: ((symbol: 'XLM' | 'USDC') => void) | undefined
  onReviewManual?: ((handoff: ManualReviewHandoff) => void) | undefined
  agentFetch?: AgentFetch | undefined
  escalation?: HumanApprovalRequiredError | null | undefined
  onDismissEscalation?: (() => void) | undefined
  quarantine?: QuarantinedDeliverableError | null | undefined
  onDismissQuarantine?: (() => void) | undefined
  externalProcurements?: ProcurementRecord[] | undefined
  assetSymbol?: ('XLM' | 'USDC') | undefined
  refreshSignal?: number | undefined
}

export function AgentControls({
  onActiveSessionChange,
  onAssetSymbolChange,
  onReviewManual,
  agentFetch,
  escalation,
  onDismissEscalation,
  quarantine,
  onDismissQuarantine,
  externalProcurements,
  assetSymbol: propAssetSymbol,
  refreshSignal,
}: AgentControlsProps) {
  const { wallet } = useWallet()
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [detectedSymbol, setDetectedSymbol] = useState<'XLM' | 'USDC'>('XLM')
  const assetSymbol = propAssetSymbol ?? detectedSymbol
  const [procurements, setProcurements] = useState<ProcurementRecord[]>([])
  const [budgetError, setBudgetError] = useState('')
  const [signerReady, setSignerReady] = useState<boolean | null>(null)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  const autoSyncAttemptedRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const onOnline = () => setIsOnline(true)
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      mountedRef.current = false
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])
  const [maxOrderInput, setMaxOrderInput] = useState('')
  const [rightsMask, setRightsMask] = useState(0)
  const [editingBounds, setEditingBounds] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [toggling, setToggling] = useState(false)
  const revision = useRef(0)
  const [drawerRecord, setDrawerRecord] = useState<ProcurementRecord | null>(null)
  const [selectedEscalation, setSelectedEscalation] = useState<HumanApprovalRequiredError | null>(null)
  const [decisionNote, setDecisionNote] = useState('')
  const [decisionBusy, setDecisionBusy] = useState(false)
  const [manualFollowUp, setManualFollowUp] = useState<{
    procurementId: string
    stemId: string
    payee: string | null
    txHash: string | null
    note: string
  } | null>(null)
  const [checkingReceiptId, setCheckingReceiptId] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState('')

  const activeSession = sessions.find((s) => s.sessionId === selectedId) ?? sessions[0]

  const refreshSessions = useCallback(async () => {
    try {
      const list = await loadAgentSessions(TESTNET.networkId, wallet?.account)
      setSessions(list)
      const preferred = list.find((s) => s.active) ?? list[0]
      setSelectedId((prev) => (prev && list.some((s) => s.sessionId === prev) ? prev : preferred?.sessionId ?? ''))
      if (preferred) {
        const acct = await db.smartAccounts.get(preferred.smartAccount).catch(() => undefined)
        const sym = acct ? (acct.assetSymbol ?? resolveAssetSymbol(acct.asset)) : undefined
        if (sym) {
          setDetectedSymbol(sym)
          onAssetSymbolChange?.(sym)
        }
        setMaxOrderInput(formatAssetAmount(preferred.maxPerOrder, sym ?? 'XLM'))
        setRightsMask(preferred.requiredRightsMask)
      }
      onActiveSessionChange?.(preferred)
    } catch {
      setSessions([])
      onActiveSessionChange?.(undefined)
    }
  }, [onActiveSessionChange, onAssetSymbolChange, wallet?.account])

  useEffect(() => {
    void refreshSessions()
    const sub = liveQuery(() => loadAgentSessions(TESTNET.networkId, wallet?.account)).subscribe({
      next: rows => setSessions(previous => rows.map(row => {
        const last = previous.find(s => s.sessionId === row.sessionId)
        return last && JSON.stringify(last) === JSON.stringify(row) ? last : row
      })),
      error: () => setBudgetError('Cannot read saved delegate balances.'),
    })
    return () => sub.unsubscribe()
  }, [refreshSessions, wallet?.account])

  useEffect(() => {
    if (!activeSession) {
      setSignerReady(null)
      onActiveSessionChange?.(undefined)
      return
    }
    let cancelled = false
    void hasDelegateKey(activeSession.delegatePubkey)
      .then((ok) => {
        if (!cancelled) setSignerReady(ok)
      })
      .catch(() => {
        if (!cancelled) setSignerReady(false)
      })
    setMaxOrderInput(formatAssetAmount(activeSession.maxPerOrder, assetSymbol))
    setRightsMask(activeSession.requiredRightsMask)
    onActiveSessionChange?.(activeSession)
    return () => {
      cancelled = true
    }
  }, [activeSession, assetSymbol, onActiveSessionChange])

  const applyLiveState = useCallback(
    async (
      session: AgentSessionRecord,
      budget: Awaited<ReturnType<typeof fetchAgentBudget>>,
      log: ProcurementRecord[],
      preserveMessages = false,
    ) => {
      const sym = budget.assetSymbol ?? resolveAssetSymbol(budget.asset)
      setDetectedSymbol(sym)
      onAssetSymbolChange?.(sym)
      // Never overwrite a tighter local maxPerOrder limit with a looser server cap.
      const localMax = BigInt(session.maxPerOrder)
      const serverMax = BigInt(budget.effectiveMaxPerOrderUnits)
      const effectiveLocalMax = localMax > 0n && localMax < serverMax ? localMax : serverMax
      const next: AgentSessionRecord = {
        ...session,
        remainingCap: budget.remainingCapUnits,
        maxPerOrder: effectiveLocalMax.toString(),
        active: !budget.paused && budget.active,
      }
      await saveAgentSession(next)
      if (!mountedRef.current) return
      setSessions((prev) => prev.map((item) => (item.sessionId === next.sessionId ? next : item)))
      setProcurements(log)
      if (!preserveMessages) {
        setStatusMessage('')
        setBudgetError('')
      }
      onActiveSessionChange?.(next)
    },
    [onActiveSessionChange, onAssetSymbolChange],
  )

  const refreshLive = useCallback(
    async (session: AgentSessionRecord, allowAutoSync = true, preserveMessages = false) => {
      if (!agentFetch && wallet) {
        setBudgetError('')
        setStatusMessage('Connecting wallet session to sync live agent budget…')
        return
      }
      setRefreshing(true)
      const version = ++revision.current
      if (!preserveMessages) setBudgetError('')
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
      try {
        const budget = await fetchAgentBudget(session.smartAccount, session.delegateId, signal, agentFetch)
        const log = await fetchAgentProcurements(session.smartAccount, session.delegateId, signal, agentFetch)
        if (version === revision.current) await applyLiveState(session, budget, log, preserveMessages)
      } catch (err) {
        if (!mountedRef.current) return
        if (
          allowAutoSync &&
          err instanceof AgentHttpError &&
          err.status === 404 &&
          wallet &&
          !autoSyncAttemptedRef.current.has(session.sessionId)
        ) {
          autoSyncAttemptedRef.current.add(session.sessionId)
          setStatusMessage('Syncing delegate with workspace service…')
          const reconciled = await autoSyncAgentSession(wallet, session, agentFetch).catch(() => null)
          if (!mountedRef.current) return
          if (reconciled) {
            setSessions((prev) => {
              const withoutOld = prev.filter(item => item.sessionId !== session.sessionId && item.sessionId !== reconciled.sessionId)
              return [reconciled, ...withoutOld]
            })
            if (reconciled.sessionId !== session.sessionId) {
              setSelectedId(reconciled.sessionId)
              // Changing the active session triggers the live budget effect.
              return
            }
            onActiveSessionChange?.(reconciled)
            try {
              const retrySignal = AbortSignal.timeout(10000)
              const budget = await fetchAgentBudget(reconciled.smartAccount, reconciled.delegateId, retrySignal, agentFetch)
              const log = await fetchAgentProcurements(reconciled.smartAccount, reconciled.delegateId, retrySignal, agentFetch)
              if (version === revision.current) await applyLiveState(reconciled, budget, log)
              return
            } catch (retryErr) {
              if (!mountedRef.current) return
              setStatusMessage('')
              setBudgetError(
                retryErr instanceof Error && retryErr.message
                  ? retryErr.message
                  : 'Could not load live agent budget.',
              )
              return
            }
          }
          setStatusMessage('')
        }
        const isOffline =
          err instanceof TypeError && /fetch|network/i.test(err.message)
        setStatusMessage('')
        setBudgetError(
          isOffline
            ? 'Live budget unavailable; will sync automatically when reconnected.'
            : err instanceof Error && err.message
              ? err.message
              : 'Could not load live agent budget.',
        )
      } finally {
        if (mountedRef.current) setRefreshing(false)
      }
    },
    [agentFetch, applyLiveState, onActiveSessionChange, wallet],
  )

  useEffect(() => {
    if (!activeSession) return
    void refreshLive(activeSession)
  }, [activeSession?.sessionId, agentFetch, isOnline, wallet?.account, refreshSignal]) // eslint-disable-line react-hooks/exhaustive-deps

  const displayedProcurements = externalProcurements ?? procurements
  const verifyingRows = displayedProcurements.filter((p) => p.state === 'verifying')

  // Automatically poll Stellar Testnet receipt checkpoints for verifying rows (survives reloads).
  useEffect(() => {
    if (verifyingRows.length === 0 || !activeSession) return
    if (wallet && !agentFetch) return
    let cancelled = false
    const checkOne = async (rec: ProcurementRecord) => {
      setCheckingReceiptId(rec.procurementId)
      try {
        const res = await verifyProcurementReceipt(rec.procurementId, AbortSignal.timeout(15000), agentFetch)
        if (cancelled) return
        if (res.state === 'approved') {
          setStatusMessage(`Approved · ${displayStemName(rec.stemId, rec.procurementId)} verified with on-chain receipt.`)
          void refreshLive(activeSession, true, true)
        } else if (res.state === 'quarantined') {
          setStatusMessage(`Verification finished with findings for ${displayStemName(rec.stemId, rec.procurementId)}.`)
          void refreshLive(activeSession, true, true)
        }
      } catch {
        // Keep polling quietly on transient network errors.
      } finally {
        if (!cancelled) setCheckingReceiptId((prev) => (prev === rec.procurementId ? null : prev))
      }
    }
    const timer = window.setInterval(() => {
      for (const rec of verifyingRows) {
        void checkOne(rec)
      }
    }, 12_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [verifyingRows.map((r) => r.procurementId).join(','), activeSession?.sessionId, agentFetch, wallet]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleToggleActive() {
    if (!activeSession) return
    setToggling(true)
    const nextActive = !activeSession.active
    setBudgetError('')
    try {
      await pauseAgentDelegate(
        activeSession.smartAccount,
        activeSession.delegateId,
        !nextActive,
        AbortSignal.timeout(10000),
        agentFetch,
      )
      revision.current++
      const updated = await setAgentSessionActive(activeSession.sessionId, nextActive)
      if (updated) {
        setSessions((prev) => prev.map((s) => (s.sessionId === updated.sessionId ? updated : s)))
        onActiveSessionChange?.(updated)
        setStatusMessage(
          nextActive
            ? 'Agent session resumed server-side. Spending remains bounded by CAP-0071 policy.'
            : 'Agent session paused server-side. Zero automated spend can run until resumed.',
        )
      }
    } catch (err) {
      setBudgetError(
        err instanceof Error
          ? err.message
          : 'Could not persist pause/resume state on the server.',
      )
    } finally {
      setToggling(false)
    }
  }

  async function handleSaveBounds() {
    if (!activeSession) return
    setSaving(true)
    setBudgetError('')
    try {
      const parsedMax = parseAssetAmount(maxOrderInput.trim(), assetSymbol)
      if (parsedMax <= 0n) throw new Error('Max per order must be positive.')
      if (parsedMax > BigInt(activeSession.remainingCap)) {
        throw new Error('Max per order cannot exceed remaining delegated budget.')
      }
      const next: AgentSessionRecord = {
        ...activeSession,
        maxPerOrder: parsedMax.toString(),
        requiredRightsMask: rightsMask,
      }
      revision.current++
      await saveAgentSession(next)
      setSessions((prev) => prev.map((s) => (s.sessionId === next.sessionId ? next : s)))
      onActiveSessionChange?.(next)
      setEditingBounds(false)
      setStatusMessage('Updated local session spending limits.')
    } catch (err) {
      setBudgetError(err instanceof Error ? err.message : 'Invalid session limits.')
    } finally {
      setSaving(false)
    }
  }

  async function handleDecision(record: ProcurementRecord, decision: 'hold' | 'request_replacement') {
    setDecisionBusy(true)
    setStatusMessage('')
    try {
      const res = await submitQuarantineDecision(
        record.procurementId,
        decision,
        decisionNote,
        AbortSignal.timeout(10000),
        agentFetch,
      )
      setProcurements((prev) =>
        prev.map((item) =>
          item.procurementId === record.procurementId
            ? {
                ...item,
                state: res.state as ProcurementRecord['state'],
                resolutionNote: res.resolutionNote,
              }
            : item,
        ),
      )
      if (decision === 'hold') {
        setStatusMessage('Procurement held in quarantine.')
        setManualFollowUp(null)
      } else {
        setStatusMessage(
          'Procurement marked refused and note saved. No message was sent to the musician. Contact the payee manually or choose a replacement recording; settled spend remains counted.',
        )
        setManualFollowUp({
          procurementId: record.procurementId,
          stemId: displayStemName(record.stemId, record.procurementId),
          payee: record.payee ?? null,
          txHash: record.txHash ?? null,
          note: res.resolutionNote ?? decisionNote.trim(),
        })
      }
      setDecisionNote('')
      setDrawerRecord(null)
    } catch (err) {
      setBudgetError(err instanceof Error ? err.message : 'Could not update quarantine decision.')
    } finally {
      setDecisionBusy(false)
    }
  }

  const activeQuarantineRecord: ProcurementRecord | null =
    drawerRecord ??
    (quarantine
      ? {
          procurementId: quarantine.procurementId,
          networkId: '',
          smartAccount: activeSession?.smartAccount ?? '',
          delegateId: activeSession?.delegateId ?? '',
          idempotencyKey: '',
          challengeDigest: '',
          state: 'quarantined',
          verificationOverall: quarantine.overall,
          exitCode: quarantine.exitCode,
          verificationReport: quarantine.verificationReport,
          stemId: null,
          asset: null,
          amountUnits: null,
          payee: null,
          requiredRightsMask: 0,
          privateOffer: false,
          escalationReason: null,
          txHash: quarantine.txHash ?? null,
          challenge: null,
          expiresAt: null,
          resolutionNote: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
      : null)

  const approved = activeQuarantineRecord?.state === 'approved'
  const quarantineFindings = activeQuarantineRecord
    ? quarantine && !drawerRecord
      ? quarantine.findings
      : extractFindings(activeQuarantineRecord)
    : []

  const activeEscalation = escalation ?? selectedEscalation
  const reviewSymbol = displayedProcurements.find(p => p.procurementId === activeEscalation?.procurementId)?.assetSymbol ?? assetSymbol
  const dismissEscalation = () => {
    setSelectedEscalation(null)
    onDismissEscalation?.()
  }

  return (
    <div className="sv-agent-bar" aria-label="Agent session controls">
      <div className="sv-agent-head">
        <div className="sv-agent-title">
          <span className="sv-agent-name">
            <IconShieldCheck size={14} />
            <strong>x402 Agent session</strong>
          </span>
          <span className="sv-agent-badges">
            {activeSession ? (
              <>
                <StatusBadge tone={activeSession.active ? 'pass' : 'warn'}>
                  {activeSession.active ? 'Armed' : 'Paused'}
                </StatusBadge>
                {signerReady !== null && (
                  <StatusBadge tone={signerReady ? 'pass' : 'neutral'}>
                    {signerReady ? 'Browser signer' : 'External key'}
                  </StatusBadge>
                )}
              </>
            ) : (
              <StatusBadge tone="neutral">No delegate</StatusBadge>
            )}
          </span>
        </div>

        {activeSession ? (
          <div className="sv-agent-metrics">
            <span className="sv-budget-pill" data-testid="agent-remaining-budget">
              Remaining: {formatAssetAmount(activeSession.remainingCap, assetSymbol)} {assetSymbol}
            </span>
            <span className="sv-budget-pill sv-budget-muted">
              Max/order: {formatAssetAmount(activeSession.maxPerOrder, assetSymbol)} {assetSymbol}
            </span>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => setEditingBounds((v) => !v)}
            >
              {editingBounds ? 'Close limits' : 'Limits'}
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => {
                window.dispatchEvent(new Event('stemproof-budget-changed'))
                void refreshLive(activeSession)
              }}
              disabled={refreshing}
              aria-label="Refresh agent budget"
            >
              <IconRefresh size={13} />
            </button>
            <button
              type="button"
              className={activeSession.active ? 'fc-btn fc-btn-secondary fc-btn-sm sv-kill-btn' : 'fc-btn fc-btn-primary fc-btn-sm'}
              onClick={() => void handleToggleActive()}
              disabled={toggling}
            >
              {activeSession.active ? (
                <>
                  <IconPause size={13} />
                  Pause agent
                </>
              ) : (
                <>
                  <IconPlay size={13} />
                  Resume agent
                </>
              )}
            </button>
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#campaigns">
              Revoke
            </a>
          </div>
        ) : (
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#campaigns">
            Configure delegate
          </a>
        )}
      </div>

      {!activeSession && (
        <p className="sv-agent-empty">
          To let Supervisor buy music, create a passkey account in Campaigns and add a delegate with a spending limit.
        </p>
      )}

      {activeSession && sessions.length > 1 && (
        <label className="sv-agent-select-row">
          <span>Active delegate</span>
          <select
            className="sp-input"
            value={activeSession.sessionId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {sessions.map((s) => (
              <option key={s.sessionId} value={s.sessionId}>
                {s.smartAccount.slice(0, 6)}… · {s.delegateId.slice(0, 8)} ·{' '}
                {formatAssetAmount(s.remainingCap, assetSymbol)} {assetSymbol} left
              </option>
            ))}
          </select>
        </label>
      )}

      {activeSession && editingBounds && (
        <div className="sv-agent-bounds">
          <label className="sp-field">
            <span>Max per order ({assetSymbol})</span>
            <input
              type="text"
              inputMode="decimal"
              className="sp-input"
              value={maxOrderInput}
              onChange={(e) => setMaxOrderInput(e.target.value)}
            />
          </label>
          <div className="sv-agent-rights">
            <span className="sv-agent-rights-label">Required rights mask</span>
            <div className="sv-checks">
              {RIGHT_BITS.map(([bit, label]) => (
                <label className="sv-check-tile" key={bit}>
                  <input
                    type="checkbox"
                    checked={(rightsMask & bit) !== 0}
                    onChange={(e) =>
                      setRightsMask((m) => (e.target.checked ? m | bit : m & ~bit))
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="sv-row">
            <button
              type="button"
              className="fc-btn fc-btn-primary fc-btn-sm"
              disabled={saving}
              onClick={() => void handleSaveBounds()}
            >
              Save session limits
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <p className="sv-status" role="status">
          {statusMessage}
        </p>
      )}
      {manualFollowUp && (
        <div className="sv-agent-warn" role="status">
          <IconAlert size={13} />
          <div>
            <strong>Manual follow-up required · {manualFollowUp.stemId}</strong>
            <p>
              No message was sent to the musician.{' '}
              {manualFollowUp.payee ? `Payee: ${manualFollowUp.payee}. ` : ''}
              {manualFollowUp.txHash ? `Tx: ${manualFollowUp.txHash}. ` : ''}
              {manualFollowUp.note ? `Saved note: ${manualFollowUp.note}` : ''}
            </p>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => setManualFollowUp(null)}
            >
              Dismiss follow-up
            </button>
          </div>
        </div>
      )}
      {budgetError && (
        <p className="sv-agent-warn" role="status">
          <IconAlert size={13} />
          <span>{budgetError}</span>
        </p>
      )}

      {displayedProcurements.length > 0 && (
        <details className="sv-details" open>
          <summary>
            <span className="sv-summary-title">
              <span>Procurement audit log</span>
              <span className="sv-summary-meta">
                {displayedProcurements.length} {displayedProcurements.length === 1 ? 'record' : 'records'}
              </span>
            </span>
          </summary>
          <div className="sv-details-body">
            <div className="sv-audit-list">
              {displayedProcurements.map((rec) => (
                <div className="sv-audit-row-wrap" key={rec.procurementId}>
                  <div className="sv-audit-row">
                    <div className="sv-audit-meta">
                      <StatusBadge tone={stateTone(rec.state)}>
                        {rec.state === 'verifying' ? (
                          <span className="sv-verifying-badge">
                            <Spinner size={11} />
                            <span>Verifying receipt</span>
                          </span>
                        ) : (
                          stateLabel(rec.state)
                        )}
                      </StatusBadge>
                      <strong className="sv-audit-stem">{displayStemName(rec.stemId, rec.procurementId)}</strong>
                      {rec.amountUnits && (
                        <span className="sv-payload-meta">
                          {formatAssetAmount(rec.amountUnits, assetSymbol)} {assetSymbol}
                        </span>
                      )}
                      {rec.txHash && (
                        <span className="sv-payload-meta">tx {rec.txHash.slice(0, 8)}…</span>
                      )}
                      {rec.escalationReason && (
                        <span className="sv-payload-meta">{REASON_LABELS[rec.escalationReason]}</span>
                      )}
                    </div>
                    <div className="sv-row">
                      {rec.state === 'verifying' && (
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          disabled={checkingReceiptId === rec.procurementId}
                          onClick={() => {
                            setCheckingReceiptId(rec.procurementId)
                            setBudgetError('')
                            void verifyProcurementReceipt(rec.procurementId, AbortSignal.timeout(15000), agentFetch)
                              .then((res) => {
                                setCheckingReceiptId((prev) => (prev === rec.procurementId ? null : prev))
                                if (res.state === 'approved') {
                                  setStatusMessage(`Approved · ${displayStemName(rec.stemId, rec.procurementId)} verified with on-chain receipt.`)
                                } else if (res.state === 'verifying') {
                                  setStatusMessage('Payment confirmed. Still finalizing your receipt (usually 1–5 min) — updates automatically.')
                                } else {
                                  setStatusMessage('Verification completed with findings; held in quarantine.')
                                }
                                if (activeSession) void refreshLive(activeSession, true, true)
                              })
                              .catch((err) => {
                                setCheckingReceiptId((prev) => (prev === rec.procurementId ? null : prev))
                                setBudgetError(err instanceof Error ? err.message : 'Could not check receipt proof.')
                              })
                          }}
                        >
                          {checkingReceiptId === rec.procurementId ? 'Checking…' : 'Check now'}
                        </button>
                      )}
                      {(rec.state === 'approved' || rec.state === 'verifying') &&
                        <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">View Library</a>}
                      {rec.state === 'awaiting_human' && (
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={() =>
                            setSelectedEscalation(
                              new HumanApprovalRequiredError({
                                reason: rec.escalationReason ?? 'private_offer',
                                message: rec.resolutionNote ?? 'Human approval is required before any spend.',
                                procurementId: rec.procurementId,
                                items: rec.reviewItems ?? rec.challenge?.items,
                                smartAccount: rec.smartAccount,
                                stemId: displayStemName(rec.stemId, rec.procurementId),
                                asset: rec.asset ?? undefined,
                                amountUnits: rec.amountUnits ?? undefined,
                                payee: rec.payee ?? undefined,
                                requiredRightsMask: rec.requiredRightsMask,
                                privateOffer: rec.privateOffer,
                                remainingCapUnits: activeSession?.remainingCap,
                                zeroSpend: true,
                              }),
                            )
                          }
                        >
                          Review escalation
                        </button>
                      )}
                      {(rec.state === 'quarantined' || rec.verificationReport) && (
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={() => {
                            setDecisionNote('')
                            setDrawerRecord(rec)
                          }}
                        >
                          Inspect findings
                        </button>
                      )}
                    </div>
                  </div>
                  {rec.state === 'verifying' && (
                    <div className="sv-verifying-note" role="status">
                      <Spinner size={12} />
                      <span>
                        Payment confirmed. Finalizing your receipt (usually 1–5 min) —{' '}
                        {checkingReceiptId === rec.procurementId ? 'checking now…' : 'updates automatically.'}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </details>
      )}

      <Dialog.Root
        open={Boolean(activeQuarantineRecord)}
        onOpenChange={(open) => {
          if (!open) {
            setDrawerRecord(null)
            onDismissQuarantine?.()
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector action-dialog">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>{approved ? 'Approved recording' : 'Quarantine detail'} · stemproof/review/2</Dialog.Title>
                <Dialog.Description>
                  {approved ? `${activeQuarantineRecord.stemId} passed offline verification.` : activeQuarantineRecord
                    ? `Deliverable did not pass offline verification (overall: ${activeQuarantineRecord.verificationOverall ?? 'unknown'}, exit ${activeQuarantineRecord.exitCode ?? 2}). It is held outside the approved queue.`
                    : ''}
                </Dialog.Description>
              </div>
              <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
            </div>
            {activeQuarantineRecord && (
              <div className="sv-quarantine-body">
                <div className="sv-quarantine-meta">
                  <StatusBadge tone={approved ? 'pass' : 'fail'}>
                    {approved ? 'Pass · Exit 0' : activeQuarantineRecord.verificationOverall === 'fail' ? 'Fail · Exit 1' : 'Unknown · Exit 2'}
                  </StatusBadge>
                  {activeQuarantineRecord.txHash && (
                    <span className="sv-payload-meta sv-mono-wrap">tx {activeQuarantineRecord.txHash}</span>
                  )}
                </div>
                <div className="sv-findings-list" role="list" aria-label="Verification findings">
                  {quarantineFindings.length > 0 ? (
                    quarantineFindings.map((f, idx) => (
                      <div className="sv-finding-row" role="listitem" key={idx}>
                        <div className="sv-finding-head">
                          <strong>{f.check ?? f.code ?? `Finding ${idx + 1}`}</strong>
                          {f.status && (
                            <StatusBadge tone={f.status === 'pass' ? 'pass' : f.status === 'fail' ? 'fail' : 'warn'}>
                              {f.status}
                            </StatusBadge>
                          )}
                        </div>
                        {f.code && <span className="sv-payload-meta">{f.code}</span>}
                        <p>{f.detail ?? f.message ?? 'Verification check did not pass.'}</p>
                      </div>
                    ))
                  ) : (
                    <p className="sv-empty-msg">No structured check entries were returned in this report.</p>
                  )}
                </div>
                {activeQuarantineRecord.state === 'quarantined' && <>
                <label className="sp-field">
                  <span>Operator note (optional)</span>
                  <input
                    type="text"
                    className="sp-input"
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Reason for hold or replacement request"
                  />
                </label>
                <div className="sv-row sv-dialog-foot">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={decisionBusy}
                    onClick={() => void handleDecision(activeQuarantineRecord, 'hold')}
                  >
                    Hold in quarantine
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary fc-btn-sm"
                    disabled={decisionBusy}
                    onClick={() => void handleDecision(activeQuarantineRecord, 'request_replacement')}
                  >
                    Request replacement
                  </button>
                </div>
                </>}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root
        open={Boolean(activeEscalation)}
        onOpenChange={(open) => {
          if (!open) dismissEscalation()
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector action-dialog">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Human approval required (409)</Dialog.Title>
                <Dialog.Description>
                  Automated agent procurement halted before signing or spending. Zero funds moved.
                </Dialog.Description>
              </div>
              <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
            </div>
            {activeEscalation && (
              <div className="sv-escalation-body">
                <div className="sp-alert sp-alert-fail sv-alert">
                  <span>
                    <strong>{REASON_LABELS[activeEscalation.reason]}</strong> · {activeEscalation.message}
                  </span>
                </div>
                <dl className="sv-escalation-dl">
                  <div>
                    <dt>Spend status</dt>
                    <dd>Zero spend executed</dd>
                  </div>
                  {activeEscalation.stemId && (
                    <div>
                      <dt>Recording</dt>
                      <dd>{activeEscalation.stemId}</dd>
                    </div>
                  )}
                  {activeEscalation.amountUnits && (
                    <div>
                      <dt>Requested price</dt>
                      <dd>{formatAssetAmount(activeEscalation.amountUnits, reviewSymbol)} {reviewSymbol}</dd>
                    </div>
                  )}
                  {activeEscalation.remainingCapUnits && (
                    <div>
                      <dt>Remaining delegated cap</dt>
                      <dd>{formatAssetAmount(activeEscalation.remainingCapUnits, reviewSymbol)} {reviewSymbol}</dd>
                    </div>
                  )}
                  {activeEscalation.payee && (
                    <div>
                      <dt>Payee</dt>
                      <dd className="sv-mono-wrap">{activeEscalation.payee}</dd>
                    </div>
                  )}
                  {activeEscalation.requiredRightsMask !== undefined && (
                    <div>
                      <dt>Required rights</dt>
                      <dd>{formatRights(activeEscalation.requiredRightsMask)}</dd>
                    </div>
                  )}
                  {activeEscalation.privateOffer && (
                    <div>
                      <dt>Offer type</dt>
                      <dd>Private negotiated offer (root passkey / manual signing required)</dd>
                    </div>
                  )}
                </dl>
                <div className="sv-row sv-dialog-foot">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={dismissEscalation}
                  >
                    Keep blocked
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary fc-btn-sm"
                    onClick={() => {
                      const escalationToHandOff = activeEscalation
                      const smartAccountId = escalationToHandOff.smartAccount ?? activeSession?.smartAccount
                      const handoffBase: ManualReviewHandoff = {
                        ...(escalationToHandOff.procurementId ? { procurementId: escalationToHandOff.procurementId } : {}),
                        reason: escalationToHandOff.reason,
                        message: escalationToHandOff.message,
                        ...(escalationToHandOff.stemId ? { stemId: escalationToHandOff.stemId } : {}),
                        ...(escalationToHandOff.asset ? { asset: escalationToHandOff.asset } : {}),
                        items: escalationToHandOff.items,
                        assetSymbol: reviewSymbol,
                        ...(escalationToHandOff.amountUnits ? { amountUnits: escalationToHandOff.amountUnits } : {}),
                        ...(escalationToHandOff.remainingCapUnits ? { remainingCapUnits: escalationToHandOff.remainingCapUnits } : {}),
                        ...(escalationToHandOff.payee ? { payee: escalationToHandOff.payee } : {}),
                        ...(escalationToHandOff.requiredRightsMask !== undefined ? { requiredRightsMask: escalationToHandOff.requiredRightsMask } : {}),
                        ...(escalationToHandOff.privateOffer !== undefined ? { privateOffer: escalationToHandOff.privateOffer } : {}),
                        ...(smartAccountId ? { smartAccount: smartAccountId } : {}),
                        savedAt: new Date().toISOString(),
                      }
                      void (async () => {
                        const acct = smartAccountId ? await db.smartAccounts.get(smartAccountId).catch(() => undefined) : undefined
                        const handoff: ManualReviewHandoff = {
                          ...handoffBase,
                          ...(acct?.campaignId ? { campaignId: acct.campaignId } : {}),
                        }
                        saveManualReview(handoff)
                        dismissEscalation()
                        onReviewManual?.(handoff)
                      })()
                    }}
                  >
                    Review and sign manually
                  </button>
                </div>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
