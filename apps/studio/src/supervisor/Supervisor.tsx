import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActionDialog, Spinner, StatusBadge, utcInputToUnixSeconds } from '@stemproof/ui'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { duration, getLimits, type Session } from '../audio/arrange'
import { applyPermission, listings } from '../catalog/arrangement'
import { arrangeEdition, decodeMix, editionBlockers } from '../catalog/editions'
import { formatAssetWithSymbol, type AssetSymbol } from '../orders/money'
import type { usePicture } from '../timeline/Picture'
import type { useProject } from '../timeline/ProjectShelf'
import { duck } from '../timeline/score'
import { RATE } from '../timeline/units'
import { useWallet } from '../wallet/WalletContext'
import {
  cancelPendingCheckout,
  HumanApprovalRequiredError,
  QuarantinedDeliverableError,
  type PendingCheckout,
  type ProcurementRecord,
} from './agentClient'
import { AgentControls } from './AgentControls'
import { displayStemName, formatCheckoutExpiry } from './agentControlsFormat'
import { findPendingCheckout, loadAgentLibrary, quoteMix, type AgentStem } from './agentMix'
import { render } from './audio'
import { Constraints, Lanes } from './Audition'
import { ask, capabilities } from './client'
import { compile, type Edit } from './compile'
import { recent, useConversations } from './conversations'
import { available, currencyExcludedMentions, formatCurrencyExclusions, formatOptionPrice, materialize, optionAsset, recheck, shortlist, type Option, type Specs } from './selection'
import { Signal } from './Signal'
import { Context } from './state'
import { executeSupervisorAgentPurchase } from './supervisorAgentCheckout'
import { SupervisorDock } from './SupervisorDock'
import { SupervisorEditView } from './SupervisorEditView'
import './supervisor.css'

const button = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'
type Project = ReturnType<typeof useProject>
type Props = {
  offers?: import('../../../../packages/stellar/src/permission').Permission[]
  review?: () => void
  controls?: ReturnType<typeof usePicture>
  project?: Project
  disabled?: boolean
  stop?: () => void
  initialEscalation?: HumanApprovalRequiredError | null
  initialQuarantine?: QuarantinedDeliverableError | null
  initialProcurements?: ProcurementRecord[]
}

export function Supervisor(props: Props) {
  const context = useContext(Context)
  if (!context || location.protocol === 'file:') return null
  return <Panel key={props.project?.id} {...props} />
}

const pendingCapabilities = new Map<string, Promise<string>>()

async function fetchCapabilities(guest: string): Promise<string> {
  try {
    return await capabilities(guest, AbortSignal.timeout(15000))
  } finally {
    pendingCapabilities.delete(guest)
  }
}

function requestCapabilities(guest: string): Promise<string> {
  let pending = pendingCapabilities.get(guest)
  if (!pending) {
    pending = fetchCapabilities(guest)
    pendingCapabilities.set(guest, pending)
  }
  return pending
}

function Panel({ project, disabled, stop, controls, offers, review, initialEscalation, initialQuarantine, initialProcurements }: Props) {
  const { scope, state, patch, send, agentPay } = useContext(Context)!
  const { wallet } = useWallet()
  const account = wallet?.account
  const { prompt, specs, options, selected, date } = state
  const [similar, rank] = useState<Map<string, number>>()
  const [progress, status] = useState('')
  const [error, report] = useState('')
  const [currencyNotice, setCurrencyNotice] = useState('')
  const [availability, setAvailability] = useState<'unknown' | 'enabled' | 'disabled'>(() => state.availability ?? 'unknown')
  const [editing, edit] = useState(false)
  const [agent, direct] = useState(false)
  const [activeSession, setActiveSession] = useState<AgentSessionRecord>()
  const [agentAsset, setAgentAsset] = useState<{ smartAccount: string; symbol: AssetSymbol }>()
  const handleAssetSymbolChange = useCallback((symbol: AssetSymbol, smartAccount?: string) => {
    if (smartAccount) setAgentAsset({ smartAccount, symbol })
  }, [])
  const [agentRefresh, setAgentRefresh] = useState(0)
  const [purchases, setPurchases] = useState<AgentStem[]>()
  const [pendingCheckouts, setPendingCheckouts] = useState<PendingCheckout[]>([])
  const [cancelingCheckout, setCancelingCheckout] = useState(false)
  const [libraryError, setLibraryError] = useState('')
  const bumpAgentRefresh = useCallback(() => setAgentRefresh(n => n + 1), [])
  useEffect(() => {
    window.addEventListener('stemproof-budget-changed', bumpAgentRefresh)
    return () => window.removeEventListener('stemproof-budget-changed', bumpAgentRefresh)
  }, [bumpAgentRefresh])
  const activeSmartAccount = activeSession?.smartAccount
  const activeAgentAsset = activeSmartAccount && agentAsset?.smartAccount === activeSmartAccount
    ? agentAsset.symbol
    : undefined
  useEffect(() => {
    setPurchases(undefined)
    setPendingCheckouts([])
    setLibraryError('')
    if (!selected || !agentPay || !activeSmartAccount) return
    const controller = new AbortController()
    void loadAgentLibrary(agentPay, controller.signal).then(snapshot => {
      if (!controller.signal.aborted) {
        setPurchases(snapshot.stems)
        setPendingCheckouts(snapshot.pendingCheckouts)
      }
    }).catch(() => {
      if (!controller.signal.aborted) setLibraryError('Could not check purchases. Refresh the agent budget before paying.')
    })
    return () => controller.abort()
  }, [selected, agentPay, activeSmartAccount, agentRefresh])
  const pendingCheckout = selected && activeSession
    ? findPendingCheckout(selected.option.rows, pendingCheckouts, activeSession.smartAccount)
    : undefined
  const quote = selected && purchases && activeSession && activeAgentAsset
    ? quoteMix(selected.option.rows, selected.session, purchases, activeSession.smartAccount, {
        account,
        accountAssetSymbol: activeAgentAsset,
      })
    : undefined
  const [escalation, setEscalation] = useState<HumanApprovalRequiredError | null>(initialEscalation ?? null)
  const [quarantine, setQuarantine] = useState<QuarantinedDeliverableError | null>(initialQuarantine ?? null)
  const [instruction, write] = useState('')
  const [summary, describe] = useState('')
  const [comparison, compare] = useState<{
    terms: string
    scope: Project['licensing']
    picture: string | undefined
    base: Session
    next: Session
    before: Blob
    after: Blob
    description: string
  }>()
  const [after, switchAudio] = useState(true)
  const film = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const current = useRef<AbortController | null>(null)
  const latest = useRef(project)
  const terms = JSON.stringify(offers)
  const latestTerms = useRef(terms)
  const position = useRef(state.position)
  const busy = !!progress
  const wav = editing ? comparison && (after ? comparison.after : comparison.before) : selected?.wav
  const useAt = date ? utcInputToUnixSeconds(date) : undefined
  function cancel() {
    current.current?.abort()
    current.current = null
    status('')
    audio.current?.pause()
  }
  useLayoutEffect(() => {
    latest.current = project
    latestTerms.current = terms
  })
  useLayoutEffect(
    () => () => {
      current.current?.abort()
    },
    [],
  )
  useLayoutEffect(() => {
    if (disabled) cancel()
  }, [disabled])
  useLayoutEffect(() => {
    if (!wav || !audio.current) return
    const player = audio.current
    const url = URL.createObjectURL(wav)
    player.src = url
    player.currentTime = position.current
    return () => {
      player.pause()
      URL.revokeObjectURL(url)
    }
  }, [wav])
  useEffect(() => {
    if (
      comparison &&
      (comparison.base !== project?.session ||
        comparison.terms !== terms ||
        comparison.scope !== project.licensing ||
        comparison.picture !== controls?.picture?.url)
    ) {
      compare(undefined)
      report('The mix changed. Request a fresh proposal.')
    }
  }, [project?.session, project?.licensing, comparison, terms, controls?.picture?.url])
  useLayoutEffect(() => {
    cancel()
    direct(false)
  }, [controls?.picture?.url])
  const isDisabledError = (e: unknown) =>
    e instanceof Error &&
    (e.name === 'SupervisorDisabledError' || /AI_BASE_URL|AI_API_KEY|AI_MODEL/i.test(e.message))
  useEffect(() => {
    if (availability !== 'unknown') return
    let active = true
    void requestCapabilities(state.guest)
      .then((guest) => {
        if (!active) return
        setAvailability('enabled')
        patch({ availability: 'enabled', ...(guest && guest !== state.guest ? { guest } : {}) })
      })
      .catch((e) => {
        if (!active) return
        if (isDisabledError(e)) {
          setAvailability('disabled')
          patch({ availability: 'disabled' })
        }
      })
    return () => {
      active = false
    }
  }, [availability, state.guest, patch])
  async function run(label: string, task: (signal: AbortSignal) => Promise<unknown>) {
    cancel()
    stop?.()
    report('')
    status(label)
    const controller = new AbortController()
    current.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    try {
      await task(signal)
    } catch (e) {
      if (!controller.signal.aborted) {
        if (isDisabledError(e)) {
          setAvailability('disabled')
          patch({ availability: 'disabled' })
          report('')
        } else if (e instanceof HumanApprovalRequiredError) {
          setEscalation(e)
        } else if (e instanceof QuarantinedDeliverableError) {
          setQuarantine(e)
        } else if (e instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(e.message)) {
          report('Connection interrupted. Check your connection and try again.')
        } else {
          report(signal.aborted ? 'Timed out. Try again.' : e instanceof Error ? e.message : 'Try again.')
        }
      }
    } finally {
      if (current.current === controller) {
        current.current = null
        status('')
      }
    }
  }
  function reset(p: Partial<typeof state>) {
    cancel()
    position.current = 0
    patch({ ...p, selected: undefined, options: [], position: 0 })
    report('')
    setCurrencyNotice('')
  }
  async function listen(option: Option, signal: AbortSignal) {
    const session = await materialize(option, signal, selected?.session)
    const wav = await render(session, signal)
    signal.throwIfAborted()
    position.current = 0
    patch({ selected: { option, session, wav }, position: 0 })
  }
  async function find(signal: AbortSignal, request: Specs, index?: number, queryText = '') {
    status('Checking signed listings…')
    const rows = await listings()
    signal.throwIfAborted()
    const skippedNote =
      index === undefined && request.asset
        ? formatCurrencyExclusions(currencyExcludedMentions(rows, request, queryText, useAt), request.asset)
        : ''
    let choices: Option[]
    try {
      choices = shortlist(
        rows,
        request,
        account,
        useAt,
        index === undefined || !selected ? undefined : { option: selected.option, index },
        similar,
      )
    } catch (err) {
      if (index === undefined) setCurrencyNotice('')
      if (skippedNote && err instanceof Error) throw Error(`${err.message} ${skippedNote}`)
      throw err
    }
    if (!choices.length) {
      if (index === undefined) setCurrencyNotice('')
      throw Error(skippedNote ? `Choose a recording to cover the opening. ${skippedNote}` : 'Choose a recording to cover the opening.')
    }
    if (index === undefined) setCurrencyNotice(skippedNote)
    patch({ options: choices })
    status('Rendering protected previews…')
    await listen(choices[0]!, signal)
    return { option: choices[0]!, skippedNote }
  }
  function guard(base: Session) {
    const p = latest.current
    if (
      terms !== latestTerms.current ||
      disabled ||
      !p?.canPropose ||
      p.session !== base ||
      p.licensing !== project?.licensing ||
      p.id !== project?.id
    )
      throw Error('Project changed. Resolve any save conflicts and try again.')
    return p
  }
  async function authenticate(signal: AbortSignal) {
    if (!send || !(await send('', signal, 'session')).ok)
      throw Error('Reconnect your wallet and request a new proposal.')
    signal.throwIfAborted()
  }
  async function change(signal: AbortSignal) {
    if (!project || !send) return
    const base = project.session
    const clips = base.clips.map((c, i) => ({
      number: i + 1,
      name: base.sources[c.source]!.name.slice(0, 50),
      start: c.start / RATE,
      length: (c.to - c.from) / RATE,
      gainPercent: (100 * base.tracks[c.track]!.gain) / getLimits().unity,
    }))
    const rows = base.sources.map(s => s.listing).filter(r => !!r)
    const {
      changes,
      clarification,
      voiceover,
      edition,
    }: {
      changes: Edit[]
      clarification: string | null
      voiceover: { start: number; end: number; percent: number } | null
      edition: { format: 'commercial' | 'social' | 'bumper'; start: number } | null
    } = await ask(
      {
        prompt: instruction,
        action: agent ? 'agent' : 'preview',
        clips,
        ...(agent && activeSession ? { agentPolicy: {
          smartAccount: activeSession.smartAccount,
          delegateId: activeSession.delegateId,
          maxPerOrderUnits: activeSession.maxPerOrder,
          remainingCapUnits: activeSession.remainingCap,
          requiredRightsMask: activeSession.requiredRightsMask,
          requestedAmountUnits: rows.reduce((sum, row) => sum + BigInt(row.grant.minPrice), 0n).toString(),
          requestedRightsMask: rows.reduce((mask, row) => mask | row.grant.allowedFlags, 0),
          privateOffer: rows.some(row => !!(row.grant.allowedFlags & 1024)),
          rightsEscalation: false,
        }} : {}),
      },
      signal,
      '',
      send,
    )
    signal.throwIfAborted()
    guard(base)
    if (clarification || Number(!!changes.length) + Number(!!voiceover) + Number(!!edition) !== 1)
      throw Error(clarification || 'Specify a clip and a time or level, a voiceover range or a timed edition.')
    const at = project.licensing.brief?.useAt ?? project.licensing.useAt
    const scoped = {
      ...base,
      sources: base.sources.map((s) => {
        const offer = offers?.find((p) => p.stemId === s.listing!.id)
        const listing =
          offer && account ? applyPermission(s.listing!, offer, account, project.licensing) : s.listing!
        if (!available(listing, at)) throw Error(listing.title + ' needs permission for this use date.')
        return { ...s, listing }
      }),
    }
    let next: Session
    if (voiceover) {
      if (voiceover.end * RATE > duration(base)) throw Error('Choose a passage inside the mix.')
      next = duck(scoped, Math.round(voiceover.start * RATE), Math.round(voiceover.end * RATE), voiceover.percent)
    } else if (edition) {
      const scopedRows = scoped.sources.map((s) => s.listing!)
      const bytes = arrangeEdition(
        { ...base, sources: scopedRows.map((r) => r.grant.source), frames: duration(base) },
        edition.format,
        [],
        edition.start,
        0,
      )
      const blocks = editionBlockers(
        bytes,
        scopedRows.map((r) => r.frames),
        scopedRows.map((r) => ({ flags: r.grant.allowedFlags })),
        scopedRows.map((r) => r.title),
      )
      if (blocks.length)
        throw Error(blocks.join(' / ') + '. Replace the recording or check permission requests in license review.')
      next = { sources: scoped.sources, ...decodeMix(bytes) }
    } else next = compile(scoped, changes)
    await recheck(
      base.sources.map((s) => s.listing!),
      project.licensing.brief?.useAt ?? project.licensing.useAt,
    )
    const description = voiceover
      ? 'Voiceover · ' + voiceover.start + '–' + voiceover.end + ' s at ' + voiceover.percent + '%'
      : edition
        ? edition.format + ' · ' + edition.start + ' s start · ' + duration(next) / RATE + ' s · Draft only'
        : changes
            .map(
              (c) =>
                'Clip ' +
                c.clip +
                ' · ' +
                c.operation +
                ' ' +
                c.value +
                (c.operation === 'trackPercent' ? '%' : ' s'),
            )
            .join(' / ')
    const proposed = await render(next, signal)
    next = { ...next, sources: base.sources }
    signal.throwIfAborted()
    if (agent) {
      await authenticate(signal)
      const p = guard(base)
      await p.commitProposal(next, signal)
      describe(description + ' · Applied. Use Studio Undo to restore the mix.')
    } else {
      const before = await render(scoped, signal)
      signal.throwIfAborted()
      guard(base)
      compare({
        terms,
        scope: project.licensing,
        picture: controls?.picture?.url,
        base,
        next,
        before,
        after: proposed,
        description,
      })
      switchAudio(true)
    }
  }
  async function handleCancelPendingCheckout(checkout: PendingCheckout) {
    if (!agentPay) return
    setCancelingCheckout(true)
    report('')
    try {
      await cancelPendingCheckout(
        {
          procurementId: checkout.procurementId,
          smartAccount: checkout.smartAccount,
          note: 'Canceled unpaid checkout in Supervisor',
        },
        AbortSignal.timeout(10000),
        agentPay,
      )
      setPendingCheckouts(prev => prev.filter(item => item.procurementId !== checkout.procurementId))
      bumpAgentRefresh()
    } catch (e) {
      report(e instanceof Error ? e.message : 'Could not cancel unpaid checkout.')
    } finally {
      setCancelingCheckout(false)
    }
  }
  const locked = !!disabled || (!!project && !project.canPropose)
  async function purchase(signal: AbortSignal) {
    if (!selected || !activeSession || !quote || !wallet || !agentPay)
      throw Error('Connect the paying wallet to open Library.')
    await executeSupervisorAgentPurchase({
      selected,
      activeSession,
      quote,
      wallet,
      account,
      agentPay,
      signal,
      onStatus: status,
      onRefresh: () => setAgentRefresh(n => n + 1),
    })
  }

  const chat = useConversations(scope ?? 'guest')
  const [licensing, setLicensing] = useState(false)
  const [historyOpen, showHistory] = useState(false)
  const [referenceKey, resetReference] = useState(0)
  const [payments, showPayments] = useState(false)
  const [pending, setPending] = useState('')
  const composer = useRef<HTMLTextAreaElement>(null)
  const response = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pending || chat.messages.length || error || payments)
      response.current?.scrollIntoView?.({ block: 'nearest' })
  }, [pending, chat.messages.length, error, payments])

  function switchChat(id: string) {
    if (id && id === chat.active) {
      showHistory(false)
      return
    }
    reset({ prompt: '', specs: undefined, date: '' })
    chat.select(id)
    resetReference(n => n + 1)
    showHistory(false)
    showPayments(false)
    setLicensing(false)
    rank(undefined)
    edit(false)
    direct(false)
    write('')
    compare(undefined)
    describe('')
    requestAnimationFrame(() => composer.current?.focus())
  }

  function describeOption(option: Option) {
    const priceLabel = optionAsset(option.rows) === 'MIXED'
      ? 'Mixed currencies (XLM and USDC)'
      : formatOptionPrice(option.price, option.rows, true)
    return (option.rows.map(row => row.title).join(', ') + ' · ' + priceLabel).slice(0, 600)
  }

  function licenseReply() {
    setLicensing(true)
    if (selected) {
      showPayments(true)
      const next = activeSession?.active && agentPay
        ? 'Review the amount due below and confirm the purchase using your agent budget.'
        : 'Choose Build and review licenses to save a new project and check the terms before signing. For agent checkout, set up a spending limit in Campaigns.'
      return describeOption(selected.option) + '\n' + next
    }
    if (project?.session.clips.length)
      return 'Review the current Studio tracks, campaign and price before signing.'
    return 'Which tracks would you like to license? Describe a sound or add recordings to Studio from Marketplace.'
  }

  function submit(text: string) {
    const request = text.trim()
    if (!request || busy) return
    if (/^(?:please )?(?:license|buy|purchase) (?:these|those|them|this|my)(?: tracks?| recordings?| stems?| mix)?(?: for me)?[.!]?$/i.test(request)) {
      cancel()
      report('')
      chat.append({ role: 'user', text: request }, { role: 'assistant', text: licenseReply() })
      patch({ prompt: '' })
      return
    }
    patch({ prompt: request })
    setPending(request)
    void run('Thinking…', async signal => {
      const guest = state.guest || await capabilities('', signal)
      signal.throwIfAborted()
      patch({ guest })
      const result: {
        intent: 'search' | 'answer' | 'license' | 'edit'
        reply: string
        constraints: Specs | null
      } = await ask({
        action: 'chat', prompt: request, history: recent(chat.messages, request),
        studioTracks: project?.session.sources.length ?? 0,
        preview: selected ? describeOption(selected.option) : '',
      }, signal, guest, send)
      signal.throwIfAborted()
      let reply = result.reply
      setLicensing(false)
      if (result.intent === 'search') {
        if (!result.constraints) throw Error('Please describe the sound or instruments you want.')
        patch({ specs: result.constraints, options: [], selected: undefined })
        const { option, skippedNote } = await find(signal, result.constraints, undefined, request)
        const tags = [...new Set(option.rows.flatMap(row => [row.genre, ...(row.tags ?? [])]).filter(Boolean))]
        reply += '\n\nFirst preview · ' + describeOption(option)
        if (skippedNote) reply += '\n' + skippedNote
        if (tags.length) reply += '\nCatalog tags · ' + tags.slice(0, 8).join(', ')
      } else if (result.intent === 'license') {
        reply = licenseReply()
      } else if (result.intent === 'edit' && project) {
        write(request)
        reply = 'Choose Edit current mix to review this instruction before sending clip details.'
      }
      chat.append({ role: 'user', text: request, search: result.intent === 'search' }, { role: 'assistant', text: reply })
      patch({ prompt: '' })
    }).finally(() => {
      setPending('')
      composer.current?.focus({ preventScroll: true })
    })
  }
  const isWelcome = !chat.messages.length && !pending && !editing && !selected && !payments && !specs && !error && !quarantine && !escalation
  const starters = ['Find Japanese music', 'License these tracks for me', 'How do I verify a WAV?']
  return (
    <section className="fc-band supervisor" aria-label="Supervisor">
      <header className="sv-toolbar">
        <div className="sv-toolbar-title">
          <h1>Supervisor</h1>
        </div>
        <div className="sv-toolbar-actions">
          <ActionDialog label="History" title="Chat history" description="Saved in this browser. Recheck availability and prices before purchasing."
            open={historyOpen} onOpenChange={showHistory} disabled={busy}>
            <div className="sv-history">
              {!chat.threads.length && <p>No saved chats yet.</p>}
              {chat.threads.map(thread => <div key={thread.id}>
                <button aria-current={thread.id === chat.active} onClick={() => switchChat(thread.id)}>
                  {thread.messages[0]?.text}
                </button>
                <button className={button} onClick={() => {
                  if (!window.confirm('Delete this conversation from this browser?')) return
                  if (thread.id === chat.active) switchChat('')
                  chat.remove(thread.id)
                }}>Delete</button>
              </div>)}
            </div>
          </ActionDialog>
          <button className={button} disabled={busy} onClick={() => switchChat('')}>+ New chat</button>
        </div>
      </header>
      <div className={'sv-dialogue' + (isWelcome ? ' is-welcome' : '')}>
        <div className="sv-stream">
          {isWelcome && (
            <div className="sv-welcome">
              <Signal />
              <h2>What are we scoring?</h2>
              <p>Find music, license a mix or ask how StemProof works.</p>
              {availability !== 'disabled' && (
                <div className="sv-starters" role="group" aria-label="Suggested prompts">
                  {starters.map((text) => (
                    <button key={text} type="button" aria-label={text} disabled={busy} onClick={() => submit(text)}>
                      {text}
                      <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden="true"><path d="M3 13 13 3M4 3h9v9"/></svg>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!editing && <div role="log" aria-label="Conversation" className="sv-log">
            {chat.messages.map((message, index) =>
              <div key={index} className={'sv-' + message.role}>
                {message.role === 'assistant' && <strong>Supervisor</strong>}
                <p>{message.text}</p>
                {message.search && !selected && availability !== 'disabled' && (
                  <button className={button} disabled={busy} onClick={() => submit(message.text)}>Search again</button>
                )}
              </div>)}
            {pending && <div className="sv-user"><p>{pending}</p></div>}
          </div>}
          <div className="sv-anchor" ref={response} />
          {!editing && licensing && !selected && !!project?.session.clips.length && review &&
            <button className={primary} disabled={locked || busy} onClick={review}>Review Studio licenses</button>}
          {chat.unsaved && <p role="alert">Browser storage unavailable. This conversation may be lost on reload.</p>}
          <div className="sv-body">
            <div hidden={!payments && !escalation && !quarantine}>
              <AgentControls
                onActiveSessionChange={setActiveSession}
                onAssetSymbolChange={handleAssetSymbolChange}
                assetSymbol={activeAgentAsset}
                agentFetch={agentPay}
                refreshSignal={agentRefresh}
                onReviewManual={(handoff) => {
                  const params = new URLSearchParams()
                  if (handoff.campaignId) params.set('id', handoff.campaignId)
                  if (handoff.procurementId) params.set('procurement', handoff.procurementId)
                  const qs = params.toString()
                  location.hash = qs ? `campaigns?${qs}` : 'campaigns'
                }}
                escalation={escalation}
                onDismissEscalation={() => setEscalation(null)}
                quarantine={quarantine}
                onDismissQuarantine={() => setQuarantine(null)}
                externalProcurements={initialProcurements}
              />
            </div>
            {editing && <div className="sv-row">
              <button className={button} onClick={() => {
                cancel()
                edit(false)
                direct(false)
                compare(undefined)
                report('')
                position.current = state.position
              }}>Back to chat</button>
              {project && <a className={button} href="#studio">Studio · {project.session.clips.length} clips</a>}
              <StatusBadge tone={agent ? 'warn' : 'neutral'}>{agent ? 'Agent' : 'Preview'}</StatusBadge>
            </div>}
            {availability === 'disabled' ? (
              <div className="sv-row">
                <p className="sv-empty-msg" role="status">
                  Supervisor is not available right now. You can keep browsing the catalog and mixing in Studio.
                </p>
                <button type="button" className={button} onClick={() => { report(''); setAvailability('unknown'); patch({ availability: undefined }) }}>
                  Check again
                </button>
              </div>
            ) : editing && project ? (
              <SupervisorEditView
                project={project}
                controls={controls}
                send={send}
                instruction={instruction}
                agent={agent}
                busy={busy}
                locked={locked}
                comparison={comparison}
                after={after}
                summary={summary}
                onInstructionChange={(val) => { write(val); compare(undefined); describe('') }}
                onAgentChange={(checked) => { cancel(); direct(checked); compare(undefined) }}
                onSubmitChange={() => run('Checking edits…', change)}
                onSwitchAudio={switchAudio}
                onApplyComparison={() => run('Checking availability…', async (signal) => {
                  if (!comparison) return
                  await recheck(
                    comparison.base.sources.map((s) => s.listing!),
                    project.licensing.brief?.useAt ?? project.licensing.useAt,
                  )
                  signal.throwIfAborted()
                  await authenticate(signal)
                  const p = guard(comparison.base)
                  await p.commitProposal(comparison.next, signal)
                  compare(undefined)
                })}
                onDiscardComparison={() => { cancel(); compare(undefined) }}
                onSuggest={(text) => {
                  cancel()
                  compare(undefined)
                  write((instruction + ' ' + text).trim().slice(0, 1600))
                }}
              />
            ) : (
              <>
                {specs && (
                  <div className="sv-accordions">
                    <Constraints
                      specs={specs}
                      date={date}
                      set={(s) => reset({ specs: s })}
                      setDate={(d) => reset({ date: d })}
                      retry={() => run('Checking catalog…', (s) => find(s, specs))}
                      busy={busy}
                    />
                  </div>
                )}
                {!!options.length && (
                  <div className="sv-options" role="group" aria-label="Mix options">
                    {options.map((o, i) => (
                      <button key={i} className={button} aria-pressed={o === selected?.option} disabled={busy}
                        onClick={() => run('Preparing audio…', (s) => listen(o, s))}>
                        Mix {i + 1} · {formatOptionPrice(o.price, o.rows)}
                      </button>
                    ))}
                  </div>
                )}
                {currencyNotice && (
                  <p className="sv-empty-msg" role="status">{currencyNotice}</p>
                )}
              </>
            )}

            {busy && (
              <div role="status" aria-live="polite" className="sv-status">
                <Spinner size={13} />
                {progress}
                <button className={button} onClick={cancel}>Cancel</button>
              </div>
            )}

            {error && (
              <div className="sp-alert sp-alert-fail sv-alert" role="alert">
                <span>{error}</span>
                {editing && review && /permission|license|signed|approved/i.test(error) && (
                  <button className={button} onClick={review}>Review permissions</button>
                )}
              </div>
            )}

            {editing && comparison && controls?.picture && (
              <video ref={film} className="sv-picture" muted playsInline src={controls.picture.url} aria-label="Comparison picture" />
            )}

            {wav && (
              <div className="sv-player">
                <audio
                  ref={audio}
                  controls
                  aria-label="Supervisor audition"
                  onPlay={(e) => {
                    stop?.()
                    if (film.current) {
                      film.current.currentTime = e.currentTarget.currentTime
                      void film.current.play().catch(() => report('Picture paused. Check the video format.'))
                    }
                  }}
                  onPause={() => film.current?.pause()}
                  onTimeUpdate={(e) => {
                    if (film.current && Math.abs(film.current.currentTime - e.currentTarget.currentTime) > 0.08)
                      film.current.currentTime = Math.min(film.current.duration, e.currentTarget.currentTime)
                    position.current = e.currentTarget.currentTime
                    if (!editing) patch({ position: position.current })
                  }}
                />
              </div>
            )}

            {!editing && selected && (
              <Lanes
                session={selected.session}
                account={account}
                replace={(i) => run('Finding a replacement…', (s) => find(s, specs!, i))}
                busy={busy}
              />
            )}
          </div>

          {!editing && selected && (
            <div className="sv-foot">
              <div className="sv-foot-meta">
                <strong>
                  {optionAsset(selected.option.rows) === 'MIXED'
                    ? 'Mixed currencies (XLM and USDC) · swap recordings to match'
                    : <>{quote?.reused.length ? 'Catalog price · ' : ''}{formatOptionPrice(selected.option.price, selected.option.rows, true)} · fees separate</>}
                </strong>
                <span>
                  {date ? 'Intended use checked · UTC' : 'Use date unresolved'} ·{' '}
                  {project ? 'Build saves a new project' : 'No draft changes'}
                </span>
              </div>
              <div className="sv-row">
                {activeSession && libraryError && <span role="alert">{libraryError}</span>}
                {activeSession && quote && (
                  <>
                    {!!quote.reused.length && (
                      <span>
                        Already purchased · {quote.reused.join(', ')} · {quote.assetSymbol ? `0 ${quote.assetSymbol} due` : 'already paid'}
                      </span>
                    )}
                    {!!quote.single.length && <span>Single placement only · {quote.single.join(', ')}</span>}
                    {quote.blocked && <span role="status">{quote.blocked}</span>}
                    {!quote.blocked && pendingCheckout && (
                      <span role="status">
                        Unpaid checkout open · {displayStemName(pendingCheckout.stemId, pendingCheckout.procurementId)} ({formatCheckoutExpiry(pendingCheckout.expiresAt)}). Cancel it before paying again.
                      </span>
                    )}
                    {!quote.blocked && pendingCheckout && (
                      <button
                        type="button"
                        className={button}
                        disabled={busy || cancelingCheckout}
                        onClick={() => void handleCancelPendingCheckout(pendingCheckout)}
                      >
                        {cancelingCheckout ? <><Spinner size={12} />Canceling…</> : 'Cancel checkout'}
                      </button>
                    )}
                    {(!!quote.reused.length || Boolean(pendingCheckout)) && <a href="#library" className={button}>View Library</a>}
                    {!quote.blocked && !pendingCheckout && quote.assetSymbol && <button type="button" className={button} disabled={busy || !activeSession.active}
                      onClick={() => run('Checking mix and prior payments…', purchase)}>
                      {busy ? <><Spinner size={12} />Checking…</> : quote.due.length
                        ? <>Buy with agent budget · {quote.due.length} {quote.due.length === 1 ? 'stem' : 'stems'} · {formatAssetWithSymbol(quote.total, quote.assetSymbol)}</>
                        : <>Save mix to Library · 0 {quote.assetSymbol}</>}
                    </button>}
                  </>
                )}
                {project ? (
                  <button
                    className={primary}
                    disabled={locked || busy}
                    onClick={() =>
                      run('Checking grants…', async (signal) => {
                        await recheck(selected.option.rows, useAt)
                        signal.throwIfAborted()
                        await guard(project.session).newProject(
                          selected.session,
                          selected.option.rows.map((r) => r.title).join(' / ').slice(0, 70),
                          useAt,
                          signal,
                        )
                        if (licensing && review) review()
                        else location.hash = 'studio'
                      })
                    }
                  >
                    {licensing && review ? 'Build and review licenses' : 'Build this mix'}
                  </button>
                ) : (
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() =>
                      run('Checking grants…', async (signal) => {
                        await recheck(selected.option.rows, useAt)
                        signal.throwIfAborted()
                        location.hash = 'studio'
                      })
                    }
                  >
                    Audition in Studio
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        {availability !== 'disabled' && (
          <SupervisorDock
            editing={editing}
            composer={composer}
            prompt={prompt}
            pending={pending}
            busy={busy}
            hasSend={Boolean(send)}
            referenceKey={referenceKey}
            activeAgent={Boolean(activeSession?.active)}
            payments={payments}
            hasProject={Boolean(project)}
            onPromptChange={(value) => patch({ prompt: value })}
            onSubmit={submit}
            onRank={(scores) => { rank(scores); reset({}) }}
            onTogglePayments={() => showPayments(!payments)}
            onStartEdit={() => { cancel(); edit(true); report(''); position.current = 0 }}
          />
        )}
      </div>
    </section>
  )
}
