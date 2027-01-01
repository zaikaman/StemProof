import { useCallback, useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  IconAlert,
  IconPause,
  IconPlay,
  IconRefresh,
  IconShieldCheck,
  StatusBadge,
} from '@stemproof/ui'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { hasDelegateKey } from '../../../../packages/stellar/src/delegateKeystore'
import { db } from '../orders/db'
import { formatAssetAmount, parseAssetAmount } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'
import { autoSyncAgentSession } from '../workspace/smartAccountSync'
import {
  AgentHttpError,
  cancelPendingCheckout,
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
  type ProcurementRecord,
} from './agentClient'
import { AgentAuditLog } from './AgentAuditLog'
import { AgentEscalationDialog, AgentQuarantineDialog } from './AgentControlsDialogs'
import { displayStemName, extractFindings, RIGHT_BITS } from './agentControlsFormat'
import type { ManualReviewHandoff } from './manualReview'

export interface AgentControlsProps {
  onActiveSessionChange?: ((session: AgentSessionRecord | undefined) => void) | undefined
  onAssetSymbolChange?: ((symbol: 'XLM' | 'USDC', smartAccount?: string) => void) | undefined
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
  const [cancelingId, setCancelingId] = useState<string | null>(null)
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
          onAssetSymbolChange?.(sym, preferred.smartAccount)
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
    void db.smartAccounts
      .get(activeSession.smartAccount)
      .then((acct) => {
        if (cancelled || !acct) return
        const sym = acct.assetSymbol ?? resolveAssetSymbol(acct.asset)
        setDetectedSymbol(sym)
        onAssetSymbolChange?.(sym, activeSession.smartAccount)
        setMaxOrderInput(formatAssetAmount(activeSession.maxPerOrder, sym))
      })
      .catch(() => {})
    setMaxOrderInput(formatAssetAmount(activeSession.maxPerOrder, assetSymbol))
    setRightsMask(activeSession.requiredRightsMask)
    onActiveSessionChange?.(activeSession)
    return () => {
      cancelled = true
    }
  }, [activeSession, assetSymbol, onActiveSessionChange, onAssetSymbolChange])

  const applyLiveState = useCallback(
    async (
      session: AgentSessionRecord,
      budget: Awaited<ReturnType<typeof fetchAgentBudget>>,
      log: ProcurementRecord[],
      preserveMessages = false,
    ) => {
      const sym = budget.assetSymbol ?? resolveAssetSymbol(budget.asset)
      setDetectedSymbol(sym)
      onAssetSymbolChange?.(sym, session.smartAccount)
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
        const isOffline = err instanceof TypeError && /fetch|network/i.test(err.message)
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

  const activeSessionId = activeSession?.sessionId
  const walletAccount = wallet?.account
  const displayedProcurements = externalProcurements ?? procurements
  const verifyingRows = displayedProcurements.filter((p) => p.state === 'verifying')
  const verifyingIdsKey = verifyingRows.map((r) => r.procurementId).join(',')
  const latestSessionRef = useRef(activeSession)
  const refreshLiveRef = useRef(refreshLive)
  const verifyingRowsRef = useRef(verifyingRows)

  useEffect(() => {
    latestSessionRef.current = activeSession
    refreshLiveRef.current = refreshLive
    verifyingRowsRef.current = verifyingRows
  })

  const prevRefreshDepsRef = useRef({ activeSessionId, agentFetch, isOnline, walletAccount, refreshSignal })
  useEffect(() => {
    const prev = prevRefreshDepsRef.current
    const refreshOnly =
      prev.activeSessionId === activeSessionId &&
      prev.agentFetch === agentFetch &&
      prev.isOnline === isOnline &&
      prev.walletAccount === walletAccount &&
      prev.refreshSignal !== refreshSignal
    prevRefreshDepsRef.current = { activeSessionId, agentFetch, isOnline, walletAccount, refreshSignal }
    const session = latestSessionRef.current
    if (!activeSessionId || !session) return
    void refreshLiveRef.current(session, true, refreshOnly)
  }, [activeSessionId, agentFetch, isOnline, walletAccount, refreshSignal])

  // Automatically poll Stellar Testnet receipt checkpoints for verifying rows (survives reloads).
  useEffect(() => {
    if (!verifyingIdsKey || !activeSessionId) return
    if (wallet && !agentFetch) return
    let cancelled = false
    const checkOne = async (rec: ProcurementRecord) => {
      setCheckingReceiptId(rec.procurementId)
      try {
        const res = await verifyProcurementReceipt(rec.procurementId, AbortSignal.timeout(15000), agentFetch)
        if (cancelled) return
        const session = latestSessionRef.current
        if (res.state === 'approved') {
          setStatusMessage(`Approved · ${displayStemName(rec.stemId, rec.procurementId)} verified with on-chain receipt.`)
          if (session) void refreshLiveRef.current(session, true, true)
        } else if (res.state === 'quarantined') {
          setStatusMessage(`Verification finished with findings for ${displayStemName(rec.stemId, rec.procurementId)}.`)
          if (session) void refreshLiveRef.current(session, true, true)
        }
      } catch {
        // Keep polling quietly on transient network errors.
      } finally {
        if (!cancelled) setCheckingReceiptId((prev) => (prev === rec.procurementId ? null : prev))
      }
    }
    const timer = window.setInterval(() => {
      for (const rec of verifyingRowsRef.current) {
        void checkOne(rec)
      }
    }, 12_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [verifyingIdsKey, activeSessionId, agentFetch, wallet])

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
      setBudgetError(err instanceof Error ? err.message : 'Could not persist pause/resume state on the server.')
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
            ? { ...item, state: res.state as ProcurementRecord['state'], resolutionNote: res.resolutionNote }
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

  function handleCancelCheckout(rec: ProcurementRecord) {
    setCancelingId(rec.procurementId)
    setBudgetError('')
    void cancelPendingCheckout(
      {
        procurementId: rec.procurementId,
        smartAccount: rec.smartAccount,
        note: 'Canceled unpaid checkout in Supervisor',
      },
      AbortSignal.timeout(10000),
      agentFetch,
    )
      .then((res) => {
        setProcurements((prev) =>
          prev.map((item) =>
            item.procurementId === rec.procurementId
              ? { ...item, state: res.state as ProcurementRecord['state'], resolutionNote: res.resolutionNote }
              : item,
          ),
        )
        setStatusMessage(`Unpaid checkout ${rec.procurementId.slice(0, 8)}… canceled. Recordings are unlocked for retry.`)
        if (activeSession) void refreshLive(activeSession, true, true)
      })
      .catch((err) => {
        setBudgetError(err instanceof Error ? err.message : 'Could not cancel unpaid checkout.')
      })
      .finally(() => {
        setCancelingId((prev) => (prev === rec.procurementId ? null : prev))
      })
  }

  function handleCheckNow(rec: ProcurementRecord) {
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

      {statusMessage && <p className="sv-status" role="status">{statusMessage}</p>}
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

      <AgentAuditLog
        procurements={displayedProcurements}
        assetSymbol={assetSymbol}
        checkingReceiptId={checkingReceiptId}
        cancelingId={cancelingId}
        remainingCap={activeSession?.remainingCap}
        onCheckNow={handleCheckNow}
        onCancelCheckout={handleCancelCheckout}
        onReviewEscalation={setSelectedEscalation}
        onInspectFindings={(rec) => {
          setDecisionNote('')
          setDrawerRecord(rec)
        }}
      />

      <AgentQuarantineDialog
        record={activeQuarantineRecord}
        findings={quarantineFindings}
        decisionNote={decisionNote}
        decisionBusy={decisionBusy}
        onDecisionNoteChange={setDecisionNote}
        onDecision={(rec, decision) => void handleDecision(rec, decision)}
        onClose={() => {
          setDrawerRecord(null)
          onDismissQuarantine?.()
        }}
      />

      <AgentEscalationDialog
        escalation={activeEscalation}
        reviewSymbol={reviewSymbol}
        activeSmartAccount={activeSession?.smartAccount}
        onDismiss={dismissEscalation}
        onReviewManual={onReviewManual}
      />
    </div>
  )
}
