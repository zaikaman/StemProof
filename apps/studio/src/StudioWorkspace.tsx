import {encodeArrangement} from './timeline/recipe'
import { RecordingCover } from './catalog/RecordingCover'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useRef } from 'react'
import {
  Select,
  IconFolder, IconChevronDown, IconArrowLeft, IconArrowRight, IconLayers, ViewTabs,
  ActionDialog, Instrument, StatusBadge, StudioHeading, PageSkeleton, testnetTxUrl,
  Fingerprint, IconFile, IconX, formatUtcSeconds,
} from '@stemproof/ui'
import type { PayoutWallet } from '@stemproof/stellar'
import { Turntable } from './timeline/Turntable'
import { Studio } from './timeline/Studio'
import { originalMix, randomId, replaceTrack, type Arrangement } from './orders/project'
import { formatXlm } from './orders/money'
import type { MonoSource } from './media/import'
import {
  audio,
  camelotForKey,
  history,
  isPreviewOnly,
  isSelfOwned,
  issue,
  labels,
  list,
  parts,
  pricingSummary,
  seconds,
  selectionWarnings,
  utc,
  type Stem,
} from './catalog/api'
import { LicenseFace, PayoutTotal } from './catalog/LicenseFace'
import { blocked } from './catalog/rules'
import { findConflictReplacements, rankCompanions } from './catalog/compatibility'
import { briefLabelParts, readBriefFile, type Brief } from './catalog/brief'
import type { Journal } from './catalog/payment'
import { CheckoutRecovery, StudioWallet, useWallet } from './wallet/WalletContext'
import { ReviewShareModal } from './workspace/ReviewShareModal'
import { ProjectManager } from './workspace/ProjectManager'
import { PurchasedLibrary, licenseWindow } from './workspace/PurchasedLibrary'
import {
  activate, currentProject, draftOf, getProject, newProject, renameProject, replaceProjectDraft,
  saveRecoverySnapshot, type Draft, type MixVersion, type Project, type RecoverySnapshot,
} from './workspace/store'
import { useDraft } from './workspace/useDraft'
import { ProjectRecovery } from './workspace/ProjectRecovery'
import { missingSlots, replaceMissingStems, resolveStems } from './workspace/recovery'
import { recutEligibility } from './recut/eligibility'

const Delivery = lazy(() => import('./catalog/Delivery').then((m) => ({ default: m.Delivery })))

type Props = {
  onSelection?: (ids: string[]) => void
  view?: string
  backups?: boolean
  wallet: PayoutWallet | undefined
  inactive?: boolean
  pendingStem?: Stem | null
  onPendingStemApplied?: () => void
}
export function StudioWorkspace({ onSelection, wallet, backups = false, view = 'studio', inactive = false, pendingStem, onPendingStemApplied }: Props) {
  const { busy: walletBusy, connectSession, setPickerOpen } = useWallet()
  const spindle = useRef<HTMLDivElement>(null)
  const focusPart = useRef<number | null>(null)
  const prevSelectedRef = useRef<Stem[]>([])
  const mixRef = useRef<Arrangement | undefined>(undefined)
  const pendingConflictCarryRef = useRef<{
    slot: number
    gainQ16: number
    mute: boolean
    allowedFlags: number
  } | null>(null)
  const walletAccountRef = useRef(wallet?.account)
  walletAccountRef.current = wallet?.account
  const [ordersOpen, showOrders] = useState(location.hash === '#orders')
  const reviewTrigger = useRef<HTMLButtonElement>(null)
  const backTrigger = useRef<HTMLButtonElement>(null)
  function switchReview(next: boolean) {
    setReview(next)
    requestAnimationFrame(() => {
      const button = next ? backTrigger : reviewTrigger
      window.scrollTo(0, 0)
      button.current?.focus()
    })
  }
  const [showMatches, setShowMatches] = useState(false)
  const [review, setReview] = useState(false)
  const [catalog, set] = useState<Stem[]>([])
  const [selected, choose] = useState<Stem[]>([])
  useEffect(() => { onSelection?.(selected.map(stem => stem.id)) }, [onSelection, selected])
  const [compatSlot, setCompatSlot] = useState<number>(1)
  const [sources, load] = useState<MonoSource[]>([])
  const [audioBusy, setAudioBusy] = useState(false)
  const [mix, change] = useState<Arrangement>()
  const [error, fail] = useState('')
  const [retry, refresh] = useState(0)
  const [client, setClient] = useState(''),
    [campaign, setCampaign] = useState('')
  const [clientBrief, setClientBrief] = useState<Brief | null>(null)
  const [briefError, failBrief] = useState('')
  const [start, from] = useState(() => utc(Date.now())),
    [end, until] = useState(() => utc(Date.now() + 365 * 86400000))
  const [recuts, toggle] = useState(true)
  const [busy, wait] = useState(false)
  const [active, open] = useState<Journal>()
  useEffect(() => {
    if (active) window.scrollTo(0, 0)
  }, [active])
  const [sharing, setSharing] = useState(false)
  const [projectsOpen, showProjects] = useState(false)
  const projectButton = useRef<HTMLButtonElement>(null)
  function closeProjects() {
    showProjects(false)
    requestAnimationFrame(() => projectButton.current?.focus())
  }
  useEffect(() => {
    if (view !== 'studio') {
      showProjects(false)
      setSharing(false)
    }
  }, [view])
  const [local, recent] = useState<Journal[]>([])
  const [remote, more] = useState<Awaited<ReturnType<typeof history>>>([])
  const [ordersRefresh, reloadOrders] = useState(0)
  const [recovery, setRecovery] = useState<{ project: Project; missing: number[]; reviewLicense: boolean }>()
  const [conflictBusy, setConflictBusy] = useState(false)
  const [session, resetSession] = useState(randomId)
  const draft = useMemo<Draft | undefined>(() => {
    if (!mix || sources.length !== 3 || selected.length !== 3 || audioBusy) return
    return {
      stemIds: [selected[0]!.id, selected[1]!.id, selected[2]!.id], arrangement: mix,
      clientName: client, campaignName: campaign, validFrom: start, validUntil: end, recutsAllowed: recuts,
      brief: clientBrief,
    }
  }, [mix, sources, selected, audioBusy, client, campaign, start, end, recuts, clientBrief])
  const purchases=local.filter(o=>o.account===wallet?.account&&o.attempt?.stage==='confirmed')
  const purchased=draft&&(purchases.find(o=>quickDifference(draft,o)==='Matches purchased edition')
    ??purchases.find(o=>o.brief.campaignId===draft.brief?.campaignId)
    ??purchases.find(o=>o.stems.every((s,i)=>s.id===draft.stemIds[i])))
  const { project, setProject, storage, conflict, flush, saver } = useDraft(draft)
  const updateMix = useCallback((next: Arrangement | undefined) => {
    mixRef.current = next
    change(next)
  }, [])
  const clearStudio = useCallback(() => {
    pendingConflictCarryRef.current = null
    prevSelectedRef.current = []
    choose([])
    load([])
    updateMix(undefined)
    setAudioBusy(false)
    setReview(false)
  }, [updateMix])
  const restore = useCallback((next: Project, stems: Stem[]) => {
    setRecovery(undefined)
    pendingConflictCarryRef.current = null
    prevSelectedRef.current = stems
    updateMix(next.arrangement)
    setProject(next)
    setClient(next.clientName)
    setCampaign(next.campaignName)
    setClientBrief(next.brief ?? null)
    failBrief('')
    from(next.validFrom)
    until(next.validUntil)
    toggle(next.recutsAllowed)
    setReview(false)
    resetSession(randomId())
    open(undefined)
    load([])
    setAudioBusy(true)
    choose(stems)
    fail('')
  }, [updateMix, setProject])

  async function selectProject(next: Project, reviewLicense = false) {
    await flush()
    const row = await activate(next)
    const missing = missingSlots(row.stemIds, catalog)
    if (missing.length) {
      clearStudio()
      setProject(row)
      setRecovery({ project: row, missing, reviewLicense })
      return
    }
    if (project?.id === row.id && row.arrangement === mix) {
      setProject(row)
      return
    }
    restore(row, resolveStems(row.stemIds, catalog))
    setReview(reviewLicense)
  }

  useEffect(() => {
    if (inactive || view !== 'studio' || !catalog.length) return
    const id = new URLSearchParams(location.hash.split('?')[1]).get('project')
    if (!id) return
    window.history.replaceState(window.history.state, '', '#studio')
    let cancelled = false
    void getProject(id).then(next => {
      if (cancelled) return
      if (!next) throw Error('Quick mix unavailable. Return to Projects and choose another mix.')
      return selectProject(next)
    }).catch(e => { if (!cancelled) fail(issue(e)) })
    return () => { cancelled = true }
  }, [inactive, view, catalog])

  async function renameCurrentProject(title: string) {
    if (!project) throw Error('Open a project first.')
    await flush()
    setProject(await renameProject(project.id, title))
  }

  async function duplicateCurrentProject(title: string) {
    if (!draft) throw Error('Wait for the recordings to load.')
    const copy = newProject(title, draft)
    await selectProject(copy)
  }

  async function restoreDraft(next: Draft, snapshotLabel: string, sourceVersion?: MixVersion) {
    if (!project) throw Error('Open a project first.')
    await flush()
    const latest = await getProject(project.id)
    if (!latest) throw Error('Project no longer exists.')
    await saveRecoverySnapshot(latest, snapshotLabel, sourceVersion)
    const row = await replaceProjectDraft(latest.id, latest.revision, next)
    const missing = missingSlots(row.stemIds, catalog)
    if (missing.length) {
      clearStudio()
      setProject(row)
      setRecovery({ project: row, missing, reviewLicense: false })
      return
    }
    restore(row, resolveStems(row.stemIds, catalog))
  }

  async function restoreVersion(version: MixVersion) {
    await restoreDraft(version, 'Before restoring V' + version.versionNumber + ' · ' + version.label, version)
  }

  async function restoreSnapshot(snapshot: RecoverySnapshot) {
    await restoreDraft(snapshot, 'Before restoring a recovery snapshot')
  }

  async function replaceUnavailable(replacements: Record<number, Stem>) {
    if (!recovery) return
    const latest = await getProject(recovery.project.id)
    if (!latest) throw Error('Project no longer exists.')
    const allowed: Record<number, Stem> = {}
    for (const slot of missingSlots(latest.stemIds, catalog)) {
      const replacement = replacements[slot]
      if (replacement) allowed[slot] = replacement
    }
    const updated = replaceMissingStems(latest, allowed)
    const row = await replaceProjectDraft(latest.id, latest.revision, draftOf(updated))
    const missing = missingSlots(row.stemIds, catalog)
    if (missing.length) {
      setProject(row)
      setRecovery({ ...recovery, project: row, missing })
      throw Error('Choose an active recording for every missing slot.')
    }
    setRecovery(undefined)
    restore(row, resolveStems(row.stemIds, catalog))
    setReview(recovery.reviewLicense)
  }

  async function loadLatestSaved() {
    if (!project) return
    setConflictBusy(true)
    fail('')
    try {
      saver.discard(project.id)
      const latest = await getProject(project.id)
      if (!latest) throw Error('Project no longer exists.')
      const missing = missingSlots(latest.stemIds, catalog)
      if (missing.length) {
        clearStudio()
        setProject(latest)
        setRecovery({ project: latest, missing, reviewLicense: false })
        return
      }
      restore(latest, resolveStems(latest.stemIds, catalog))
    } catch (e) {
      fail(issue(e))
    } finally {
      setConflictBusy(false)
    }
  }

  async function saveConflictCopy() {
    if (!project || !draft) {
      fail('Wait for the recordings to load before saving a copy.')
      return
    }
    setConflictBusy(true)
    fail('')
    try {
      saver.discard(project.id)
      const copy = newProject((project.title || 'Untitled project') + ' (recovered copy)', draft)
      const row = await activate(copy)
      setProject(row)
    } catch (e) {
      fail(issue(e))
    } finally {
      setConflictBusy(false)
    }
  }

  const refreshOrders = useCallback(() => reloadOrders((value) => value + 1), [])

  async function licenseAgain(entry: Journal) {
    const period = licenseWindow(entry)
    const [client, ...campaign] = entry.brief.label.split(' / ')
    const next = newProject(entry.brief.label, {
      stemIds: [entry.stems[0]!.id, entry.stems[1]!.id, entry.stems[2]!.id],
      arrangement: entry.mix,
      clientName: entry.clientName ?? (campaign.length ? client! : ''),
      campaignName: entry.campaignName ?? (campaign.join(' / ') || entry.brief.label),
      validFrom: utc(period.start * 1000), validUntil: utc(period.end * 1000),
      recutsAllowed: entry.order.privateTerms.every(t => t.flags & 64), brief: null,
    })
    await selectProject(next, true)
    location.hash = 'studio'
  }
  useEffect(() => { open(undefined) }, [view])
  useEffect(() => {
    if (active && active.account !== wallet?.account) open(undefined)
  }, [wallet, active])
  useEffect(() => {
    let closed = false
    fail('')
    setRecovery(undefined)
    prevSelectedRef.current = []
    pendingConflictCarryRef.current = null
    load([])
    updateMix(undefined)
    setReview(false)
    Promise.all([list(retry > 0), flush().then(currentProject).catch(() => undefined)])
      .then(([data, saved]) => {
        if (closed) return
        if (saved) {
          set(data)
          const missing = missingSlots(saved.stemIds, data)
          if (missing.length) {
            clearStudio()
            setProject(saved)
            setRecovery({ project: saved, missing, reviewLicense: false })
            return
          }
          try {
            restore(saved, resolveStems(saved.stemIds, data))
            return
          } catch (e) {
            fail(issue(e))
            setProject(undefined)
          }
        }
        const requested = new URLSearchParams(location.search).get('stem')
        const choices = parts.map((_, i) => {
          const rows = data.filter((s) => s.grant.slot === i)
          const item =
            (requested ? rows.find((s) => s.id === requested) : undefined) ??
            rows.find(
              (s) => s.seeded && s.grant.allowedFlags === 127 && s.grant.payee !== walletAccountRef.current,
            ) ??
            rows.find((s) => s.grant.payee !== walletAccountRef.current) ??
            rows[0]
          if (!item) throw Error('No active ' + parts[i] + ' recording.')
          return item
        })
        if (!closed) {
          set(data)
          choose(choices)
          const preferred = [1, 2, 0].find((slotIdx) =>
            data.some((s) => s.active !== false && s.grant.slot === slotIdx && s.id !== choices[slotIdx]?.id),
          )
          if (preferred !== undefined) setCompatSlot(preferred)
          const earliest = Math.max(...choices.map((s) => Number(s.grant.validFrom)))
          const cutoff = Math.min(...choices.map((s) => Number(s.grant.validUntil)))
          from((current) =>
            Number(seconds(current)) < earliest ? utc(Math.ceil(earliest / 60) * 60000) : current,
          )
          until((current) => (Number(seconds(current)) > cutoff ? utc(cutoff * 1000) : current))
          if (requested) {
            const url = new URL(location.href)
            url.searchParams.delete('stem')
            window.history.replaceState(null, '', url)
            if (!choices.some((s) => s.id === requested))
              fail('This recording is not active. Check the start and end dates.')
          }
        }
      })
      .catch((e) => {
        if (!closed) fail(issue(e))
      })
    return () => {
      closed = true
    }
  }, [retry, updateMix, restore, flush, setProject, clearStudio])
  useEffect(() => {
    if (!pendingStem || !selected.length) return
    fail('')
    setReview(false)
    open(undefined)
    set((prev) => (prev.some((s) => s.id === pendingStem.id) ? prev : [pendingStem, ...prev]))
    if (selected[pendingStem.grant.slot]?.id !== pendingStem.id) {
      load([])
      setAudioBusy(true)
      choose((prev) => prev.map((x, idx) => (idx === pendingStem.grant.slot ? pendingStem : x)))
    }
    const url = new URL(location.href)
    if (url.searchParams.has('stem')) {
      url.searchParams.delete('stem')
      window.history.replaceState(null, '', url)
    }
    onPendingStemApplied?.()
  }, [pendingStem, selected, onPendingStemApplied])

  useEffect(() => {
    if (inactive || pendingStem || !selected.length) return
    const requested = new URLSearchParams(location.search).get('stem')
    if (!requested) return
    let closed = false
    const applyStem = (target: Stem) => {
      if (closed) return
      fail('')
      setReview(false)
      open(undefined)
      if (selected[target.grant.slot]?.id !== target.id) {
        load([])
        setAudioBusy(true)
        choose((prev) => prev.map((x, idx) => (idx === target.grant.slot ? target : x)))
      }
      const url = new URL(location.href)
      url.searchParams.delete('stem')
      window.history.replaceState(null, '', url)
    }
    const existing = catalog.find((s) => s.id === requested)
    if (existing) {
      applyStem(existing)
    } else {
      void list(true)
        .then((fresh) => {
          if (closed) return
          set(fresh)
          const found = fresh.find((s) => s.id === requested)
          if (found) {
            applyStem(found)
          } else {
            const url = new URL(location.href)
            url.searchParams.delete('stem')
            window.history.replaceState(null, '', url)
            fail('This recording is not active. Check the start and end dates.')
          }
        })
        .catch(() => {})
    }
    return () => {
      closed = true
    }
  }, [inactive, pendingStem, selected.length, catalog])

  useEffect(() => {
    let closed = false
    if (!selected.length) {
      prevSelectedRef.current = []
      load([])
      updateMix(undefined)
      setAudioBusy(false)
      return
    }
    setAudioBusy(true)
    Promise.all(selected.map(audio))
      .then((data) => {
        if (!closed) {
          let nextMix: Arrangement
          if (prevSelectedRef.current.length === selected.length && mixRef.current) {
            let merged = mixRef.current
            const carry = pendingConflictCarryRef.current
            for (let i = 0; i < selected.length; i++) {
              if (prevSelectedRef.current[i]?.id !== selected[i]?.id) {
                merged = replaceTrack(merged, i, data[i]!.frames)
                if (carry && carry.slot === i) {
                  const carried = { ...merged.tracks[i]! }
                  if (carry.allowedFlags & 16) carried.gainQ16 = carry.gainQ16
                  if (carry.allowedFlags & 32) carried.mute = carry.mute
                  merged = {
                    ...merged,
                    tracks: merged.tracks.map((tr, idx) => (idx === i ? carried : tr)),
                  }
                }
              }
            }
            pendingConflictCarryRef.current = null
            nextMix = merged
          } else {
            pendingConflictCarryRef.current = null
            nextMix = originalMix(data)
          }
          prevSelectedRef.current = selected
          updateMix(nextMix)
          load(data)
          setAudioBusy(false)
        }
      })
      .catch((e) => {
        if (!closed) {
          setAudioBusy(false)
          fail(issue(e))
        }
      })
    return () => {
      closed = true
    }
  }, [selected, updateMix])
  useEffect(() => {
    let closed = false
    recent([])
    more([])
    if (wallet) {
      void import('./catalog/payment')
        .then(({ orders }) => orders.where('account').equals(wallet.account).reverse().sortBy('created'))
        .then((rows) => {
          if (!closed) recent(rows)
        })
        .catch(() => {
          if (!closed) fail('Cannot read local order history. Enable browser storage before checkout.')
        })
      void history(wallet.account)
        .then((rows) => {
          if (!closed) more(rows)
        })
        .catch(() => {})
    }
    return () => {
      closed = true
    }
  }, [wallet, active, view, ordersRefresh])
  const swapSlot = useCallback((slot: number, replacement: Stem, carryCompatibleEdits = false) => {
    const currentTrack = mixRef.current?.tracks[slot]
    pendingConflictCarryRef.current =
      carryCompatibleEdits && currentTrack
        ? {
            slot,
            gainQ16: currentTrack.gainQ16,
            mute: currentTrack.mute,
            allowedFlags: replacement.grant.allowedFlags,
          }
        : null
    focusPart.current = slot
    load([])
    setAudioBusy(true)
    fail('')
    choose((prev) => prev.map((x, k) => (k === slot ? replacement : x)))
  }, [])
  const preview = selected.some((s) => s.id === s.grantSignature)
  const recut = useMemo(
    () => mix && selected.length === 3
      ? recutEligibility(mix, selected.map((s, index) => ({
          flags: s.grant.allowedFlags, frames: s.frames, label: s.artistName || parts[index] || 'Track ' + (index + 1),
        })))
      : { allowed: false, blockers: [] as string[] },
    [mix, selected],
  )
  const recutBlockedNames = selected.filter((s) => !(s.grant.allowedFlags & 64)).map((s) => s.title)
  const canCut = recutBlockedNames.length === 0 && recut.allowed
  const pricing = pricingSummary(selected, wallet?.account)
  const conflicts = useMemo(
    () =>
      mix && selected.length === 3
        ? findConflictReplacements(catalog, selected, mix, { payer: wallet?.account, limit: 3 })
        : [],
    [catalog, selected, mix, wallet?.account],
  )
  const companions = useMemo(
    () =>
      selected.length === 3
        ? rankCompanions(catalog, selected, compatSlot, mix, {
            payer: wallet?.account,
            excludeSelected: true,
            limit: 4,
          })
        : [],
    [catalog, selected, compatSlot, mix, wallet?.account],
  )
  const slotAltCounts = useMemo(
    () =>
      parts.map((_, slotIdx) =>
        selected.length === 3
          ? catalog.filter(
              (s) => s.active !== false && s.grant.slot === slotIdx && s.id !== selected[slotIdx]?.id,
            ).length
          : 0,
      ),
    [catalog, selected],
  )
  const nonPermissionWarnings = selectionWarnings(selected, wallet?.account)
  const earliest = Math.max(...selected.map(s => Number(s.grant.validFrom)))
  const latest = Math.min(...selected.map(s => Number(s.grant.validUntil)))
  const firstMinute = Math.ceil(earliest / 60) * 60
  const lastMinute = Math.floor(latest / 60) * 60
  const validDates = Number(seconds(start)) >= earliest && Number(seconds(end)) <= latest &&
    Number(seconds(start)) < Number(seconds(end))
  const face = clientBrief
    ? briefLabelParts(clientBrief.label)
    : { campaign: campaign.trim(), client: client.trim() }
  const briefFitsRecordings = !clientBrief ||
    (Number(clientBrief.useAt) >= firstMinute && Number(clientBrief.useAt) < lastMinute)
  const briefDateValid = !clientBrief ||
    (Number(seconds(start)) <= Number(clientBrief.useAt) && Number(clientBrief.useAt) < Number(seconds(end)))
  function fitBriefDates(brief = clientBrief) {
    if (!brief) return
    const useAt = Number(brief.useAt)
    if (useAt < firstMinute || useAt >= lastMinute) return
    const floorMinute = Math.floor(useAt / 60) * 60
    if (Number(seconds(start)) > useAt) from(utc(floorMinute * 1000))
    if (Number(seconds(end)) <= useAt) until(utc((floorMinute + 60) * 1000))
  }
  async function importBrief(file: File) {
    failBrief('')
    try {
      const brief = await readBriefFile(file)
      setClientBrief(brief)
      const label = briefLabelParts(brief.label)
      setCampaign(label.campaign)
      setClient(label.client)
      fitBriefDates(brief)
    } catch (e) {
      failBrief(issue(e))
    }
  }
  const warnings = [...(mix ? blocked(selected, mix) : []), ...nonPermissionWarnings]
  const total = pricing.overflow ? '' : formatXlm(pricing.totalStroops)
  const payLabel = busy
    ? 'Checking transaction…'
    : pricing.paidCount === 3
      ? 'Pay 3 musicians on Stellar Testnet'
      : pricing.paidCount === 2
        ? 'Pay 2 musicians on Stellar Testnet'
        : pricing.paidCount === 1
          ? 'Pay 1 musician on Stellar Testnet'
          : 'Pay musicians on Stellar Testnet'
  const pending = local.find((j) => !j.attempt && !j.expired)
  const pickers = selected.map((s, i) => {
    const camelot = camelotForKey(s.musicalKey)
    return (
      <div className="sg-part" key={s.id}>
        <RecordingCover stem={s} />
        {/* Native selectedcontent copies the option only when the selection changes. */}
        <Select
          key={isSelfOwned(s, wallet?.account) ? 'owned' : 'licensed'}
          ref={(node) => {
            if (node && focusPart.current === i && !audioBusy) {
              if (document.activeElement === document.body) node.focus({ preventScroll: true })
              focusPart.current = null
            }
          }}
          aria-label={parts[i]}
          value={s.id}
          onChange={(e) => {
            const next = catalog.find((y) => y.id === e.target.value)
            if (next) swapSlot(i, next, false)
          }}
        >
          {catalog
            .filter((x) => x.grant.slot === i)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.title} · {x.artistName} ·{' '}
                {isPreviewOnly(x)
                  ? 'Preview only'
                  : isSelfOwned(x, wallet?.account)
                    ? '0 XLM (Your stem)'
                    : formatXlm(x.grant.minPrice) + ' XLM'}
              </option>
            ))}
        </Select>
        {(s.bpm || s.musicalKey) && (
          <div className="sg-part-meta">
            {s.bpm ? <span>{s.bpm} BPM</span> : null}
            {s.musicalKey ? (
              <span>
                {s.musicalKey}
                {camelot ? ` (${camelot})` : ''}
              </span>
            ) : null}
          </div>
        )}
        <div className="sg-rules">
          {isPreviewOnly(s) && <strong>Preview only · not for sale</strong>}
          {labels.map((name, k) =>
            s.grant.allowedFlags & (1 << k) ? null : <strong key={name}>{name} locked</strong>,
          )}
        </div>
      </div>
    )
  })
  const anchorStems = selected.filter((_, idx) => idx !== compatSlot)
  const anchorBpms = Array.from(new Set(anchorStems.map((s) => s.bpm).filter((b): b is number => Boolean(b))))
  const anchorKeys = Array.from(
    new Set(
      anchorStems
        .map((s) => {
          if (!s.musicalKey) return null
          const cam = camelotForKey(s.musicalKey)
          return cam ? `${s.musicalKey} (${cam})` : s.musicalKey
        })
        .filter((k): k is string => Boolean(k)),
    ),
  )
  const anchorSummary =
    anchorBpms.length || anchorKeys.length
      ? `Matching against ${[anchorBpms.map((b) => `${b} BPM`).join('/'), anchorKeys.join(', ')].filter(Boolean).join(' · ')}`
      : 'Matching against active mix'
  const notice = error && (
    <div className="fc-band">
      <p role="alert">{error}</p>
      <button className="fc-btn fc-btn-secondary" onClick={() => refresh(retry + 1)}>
        Reload catalog
      </button>
    </div>
  )
  return (
    <>
      {sharing && wallet && project && !recovery && view === 'studio' && (
        <ReviewShareModal key={wallet.account} project={{ ...project, ...draft }} catalog={catalog}
          orders={local} wallet={wallet} close={() => setSharing(false)}
          openProjects={() => { setSharing(false); showProjects(true) }} />
      )}
      {projectsOpen && view === 'studio' && project && (
        <ProjectManager close={closeProjects} project={{ ...project, ...draft }} catalog={catalog}
          onOpen={next => selectProject(next)}
          onCreate={title => {
            if (!draft) throw Error('Wait for the recordings to load.')
            return selectProject(newProject(title, {
              ...draft, clientName: '', campaignName: '', brief: null, arrangement: originalMix(sources),
            }))
          }}
          onRename={renameCurrentProject}
          onDuplicate={duplicateCurrentProject}
          onRestoreVersion={restoreVersion}
          onRestoreSnapshot={restoreSnapshot} />
      )}
      {view === 'library' && !active && (
        <PurchasedLibrary backups={backups} account={wallet?.account} orders={local} remote={remote}
          onExport={open} onLicense={licenseAgain} onOrdersChanged={refreshOrders} busy={busy || !catalog.length} />
      )}
      {active && (
        <Suspense fallback={<PageSkeleton variant="panel" label="Loading order…" />}>
          <Delivery returnLabel={view === 'library' ? 'Back to library' : 'Back to studio'}
            key={active.txHash} entry={active} wallet={wallet} refreshOrders={refreshOrders} close={() => open(undefined)} />
        </Suspense>
      )}
      <div hidden={!!active || view === 'library'}>
        {!recovery && <StudioHeading
          title={review ? 'Review license' : 'Quick mix'}
          actions={review && (
            <div className="sg-row">
              {!inactive && !active && <StudioWallet />}
              <button type="button" className="fc-btn fc-btn-secondary"
                ref={backTrigger} onClick={() => switchReview(false)} disabled={busy}>
                <IconArrowLeft size={16} />Back to mix
              </button>
            </div>
          )}
        >
          <Turntable spindle={spindle} />
          <div className="sg-row sg-audio-quality">
            {!review && !busy && <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio?mode=arrange"><IconLayers size={15}/>Multitrack Studio</a>}
            {project && <button ref={projectButton} type="button" className="fc-btn fc-btn-sm pw-project"
              title="Switch projects and manage versions" aria-label={'Projects · ' + project.title}
              aria-haspopup="dialog" aria-expanded={projectsOpen} disabled={busy}
              onClick={() => showProjects(true)}>
              <IconFolder size={16} /><span>{project.title}</span><IconChevronDown size={15} />
            </button>}
            <span role="status" className="sp-field-hint">{storage}</span>
            {project && !preview && wallet && !recovery && <button className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => setSharing(true)}>Share review</button>}
          </div>
        </StudioHeading>}
        {notice}
        {conflict && !recovery && <section className="fc-band pw-conflict" role="alert" aria-label="Draft conflict">
          <div className="pw-conflict-copy">
            <strong>Another tab saved newer edits to this project.</strong>
            <p>Your unsaved changes did not overwrite them. Load the latest saved project, or keep these edits as a separate copy.</p>
          </div>
          <div className="sg-row">
            <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={conflictBusy}
              onClick={() => void loadLatestSaved()}>Load latest saved</button>
            <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" disabled={conflictBusy}
              onClick={() => void saveConflictCopy()}>Save my edits as a copy</button>
          </div>
        </section>}
        {recovery ? (
          <ProjectRecovery project={recovery.project} missing={recovery.missing} catalog={catalog} backRef={projectButton}
            onReplace={replaceUnavailable} onCancel={() => showProjects(true)} />
        ) : <>
        {!selected.length && !error && (
          <p className="fc-band" role="status">
            Loading recordings…
          </p>
        )}
        {!!selected.length && (
          <fieldset disabled={busy}>
            <div hidden={review}>
              {audioBusy && (
                <p role="status" className="fc-band">
                  Loading recordings…
                </p>
              )}
              {!audioBusy && !sources.length && <div className="fc-band sg-grid">{pickers}</div>}
              {sources.length === 3 && mix && (
                <Studio
                  key={session + selected.map((x) => x.id).join()}
                  sources={sources}
                  initialArrangement={mix}
                  spindle={spindle}
                  orderId={session}
                  reviewing={review || !!active || inactive || view !== 'studio'}
                  projectsOpen={projectsOpen}
                  credits={pickers}
                  onChange={updateMix}
                />
              )}
            </div>
            {!review&&draft&&purchased&&<p className="sp-field-hint">
                {quickDifference(draft,purchased)} · The purchase is unchanged.{' '}
                <button className="fc-btn fc-btn-sm fc-btn-secondary" onClick={()=>open(purchased)}>Open purchased edition</button>
              </p>}
              {!review && <div className="sg-dock">
              <section aria-label="Compatible stems">
                <ActionDialog wide open={showMatches} onOpenChange={setShowMatches}
                  icon={<IconLayers size={15} />}
                  label={companions[0] ? `Compatible stems · ${companions[0].overall}% match` : 'Compatible stems'}
                  title="Compatible stems" description={anchorSummary}>
                  <ViewTabs label="Companion slot" className="sg-compat-tabs" panel="companion-results"
                    value={compatSlot} onChange={setCompatSlot}
                    views={parts.map((name, idx) => ({
                      id: idx, label: <><Instrument index={idx} />{name} ({slotAltCounts[idx] ?? 0})</>,
                    }))} />
                  <div id="companion-results" role="tabpanel" aria-label={parts[compatSlot]}>
                    {companions.length === 0 ? (
                      <p className="sp-field-hint">
                        No alternative active {parts[compatSlot]?.toLowerCase()} recordings in the catalog yet.
                      </p>
                    ) : (
                      <div className="sg-compat-grid">
                        {companions.map((item) => {
                          const self = isSelfOwned(item.stem, wallet?.account)
                          const priceText = self
                            ? '0 XLM (Your stem)'
                            : `${formatXlm(item.stem.grant.minPrice)} XLM`
                          const cam = camelotForKey(item.stem.musicalKey)
                          const scoreTone = !item.legalCompatible
                            ? 'fail'
                            : item.overall >= 85
                              ? 'pass'
                              : 'warn'
                          return (
                            <article key={item.stem.id} className="sg-compat-card">
                              <div className="sg-compat-card-top">
                                <div className="sg-compat-title">
                                  <strong>{item.stem.title}</strong>
                                  <span className="sp-field-hint">
                                    {item.stem.artistName} · {priceText}
                                  </span>
                                </div>
                                <span className="sg-compat-score" data-tone={scoreTone}>
                                  {item.overall}% match
                                </span>
                              </div>
                              <div className="sg-compat-tags">
                                <StatusBadge tone={item.legalCompatible ? 'pass' : 'fail'}>
                                  {item.legalCompatible ? 'Compatible' : 'Restricted'}
                                </StatusBadge>
                                {item.stem.genre && <span className="mp-tag">{item.stem.genre}</span>}
                                {item.stem.bpm && <span className="mp-tag">{item.stem.bpm} BPM</span>}
                                {item.stem.musicalKey && (
                                  <span className="mp-tag">
                                    {item.stem.musicalKey}
                                    {cam ? ` · ${cam}` : ''}
                                  </span>
                                )}
                              </div>
                              <p className="sg-compat-reasons">{item.reasons.join(' · ')}</p>
                              <div className="sg-compat-actions">
                                <button
                                  type="button"
                                  className="fc-btn fc-btn-secondary fc-btn-sm"
                                  onClick={() => { setShowMatches(false); swapSlot(compatSlot, item.stem, false) }}
                                >
                                  Use in {parts[compatSlot]}
                                </button>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </ActionDialog>
              </section>
              {!inactive && !active && view !== 'library' && <StudioWallet />}
              <div className="sg-total" aria-live="polite" aria-atomic="true">
                <strong className="sp-mono">{pricing.overflow ? 'Total unavailable' : total + ' XLM'}</strong>
                <span>{pricing.selfCount > 0 ? `${pricing.selfCount} self-owned · 0 XLM` : 'Before network fee'}</span>
              </div>
              <button type="button" className="fc-btn fc-btn-primary"
                ref={reviewTrigger} disabled={!mix || audioBusy} onClick={() => switchReview(true)}>
                Review license <IconArrowRight size={16} />
              </button>
            </div>}
            {conflicts.length > 0 && (
              <section className="fc-band sg-conflict-panel" role="alert" aria-label="License permission conflict">
                {conflicts.map((conflict) => {
                  const untouched = parts.filter((_, idx) => idx !== conflict.slot).join(' and ')
                  return (
                    <div key={conflict.stem.id} className="sg-conflict-card">
                      <div className="sg-conflict-head">
                        <StatusBadge tone="fail">Permission conflict</StatusBadge>
                        <p>{conflict.reasons.join(' ')}</p>
                        {conflict.replacements[0] && <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={() => swapSlot(conflict.slot, conflict.replacements[0]!.stem, true)}>
                          Swap to {conflict.replacements[0].stem.title} · {conflict.replacements[0].overall}% match
                        </button>}
                      </div>
                      {conflict.replacements.length > 0 ? (
                        <details className="sg-details">
                          <summary>Compare replacements · Keep {untouched} edits</summary>
                          <div className="sg-conflict-list">
                            {conflict.replacements.map((rep, index) => {
                              const self = isSelfOwned(rep.stem, wallet?.account)
                              const priceText = self
                                ? '0 XLM (Your stem)'
                                : `${formatXlm(rep.stem.grant.minPrice)} XLM`
                              const cam = camelotForKey(rep.stem.musicalKey)
                              return (
                                <div key={rep.stem.id} className="sg-conflict-option">
                                  <div className="sg-conflict-option-main">
                                    <div className="sg-row">
                                      <strong>{rep.stem.title}</strong>
                                      <span className="sg-compat-score" data-tone="pass">
                                        {rep.overall}% match
                                      </span>
                                    </div>
                                    <span className="sp-field-hint">
                                      {rep.stem.artistName} · {priceText}
                                      {rep.stem.bpm ? ` · ${rep.stem.bpm} BPM` : ''}
                                      {rep.stem.musicalKey
                                        ? ` · ${rep.stem.musicalKey}${cam ? ` (${cam})` : ''}`
                                        : ''}
                                    </span>
                                    <span className="sg-conflict-fit">{rep.reasons.join(' · ')}</span>
                                  </div>
                                  {index > 0 && <div className="sg-conflict-option-actions">
                                    <button
                                      type="button"
                                      className="fc-btn fc-btn-secondary fc-btn-sm"
                                      onClick={() => swapSlot(conflict.slot, rep.stem, true)}
                                    >
                                      Swap to {rep.stem.title}
                                    </button>
                                  </div>}
                                </div>
                              )
                            })}
                          </div>
                        </details>
                      ) : (
                        <p className="sp-field-hint">
                          No active {parts[conflict.slot]?.toLowerCase()} recording in the catalog permits these
                          edits yet. Undo the edit or{' '}
                          <a href="#publish">publish a stem with matching permissions</a>.
                        </p>
                      )}
                    </div>
                  )
                })}
              </section>
            )}
            {nonPermissionWarnings.map((w) => (
              <p role="alert" key={w}>
                {w}
              </p>
            ))}
            {review && !active && <section className="fc-console sg-checkout license-sheet">
              <div className="sg-form">
                <h2>{clientBrief ? 'Client brief' : 'Campaign brief'}</h2>
                <div className="license-brief">
                  <div className={clientBrief ? 'license-brief-card' : undefined}>
                    <LicenseFace campaign={face.campaign} client={face.client}
                      frames={mix?.masterFrames ?? 0} recuts={canCut && recuts}
                      recutNote={canCut ? undefined : (recutBlockedNames.length
                        ? 'Recuts blocked by ' + recutBlockedNames.join(', ') + '.'
                        : recut.blockers[0])} />
                    {clientBrief && <div className="license-brief-meta">
                      <span>Intended use · {formatUtcSeconds(clientBrief.useAt)}</span>
                      <dl>
                        <div><dt>Campaign ID</dt><dd><Fingerprint label="Campaign ID" value={clientBrief.campaignId} /></dd></div>
                        <div><dt>Recipient ID</dt><dd><Fingerprint label="Recipient ID" value={clientBrief.recipientId} /></dd></div>
                      </dl>
                    </div>}
                  </div>
                  <div className="license-brief-head">
                    <p className="sp-field-hint">{clientBrief
                      ? 'Using the client’s campaign and recipient IDs.'
                      : 'Use your client’s brief or enter the details below.'}</p>
                    {clientBrief ? (
                      <button type="button" className="fc-btn fc-btn-ghost fc-btn-sm"
                        onClick={() => { setClientBrief(null); failBrief('') }}>
                        <IconX size={14} />Remove brief
                      </button>
                    ) : (
                      <label className="fc-btn fc-btn-secondary fc-btn-sm">
                        <input type="file" className="sr-only-file" aria-label="Import client brief"
                          accept=".json,application/json"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (file) void importBrief(file)
                          }} />
                        <IconFile size={14} />Import brief
                      </label>
                    )}
                  </div>
                  {briefError && <p className="sp-alert sp-alert-fail" role="alert">{briefError}</p>}
                </div>
                {!clientBrief && <>
                  <label>
                    Client
                    <input className="sp-input" maxLength={40} value={client} onChange={(e) => setClient(e.target.value)} />
                  </label>
                  <label>
                    Campaign
                    <input className="sp-input" maxLength={60} value={campaign} onChange={(e) => setCampaign(e.target.value)} />
                  </label>
                </>}
                <div className="license-dates">
                  <label>
                    Starts · UTC
                    <input className="sp-input" type="datetime-local" value={start}
                      min={utc(firstMinute * 1000)} max={utc(lastMinute * 1000)}
                      aria-invalid={!validDates} onChange={(e) => from(e.target.value)} />
                  </label>
                  <label>
                    Ends · UTC
                    <input className="sp-input" type="datetime-local" value={end}
                      min={utc(firstMinute * 1000)} max={utc(lastMinute * 1000)}
                      aria-invalid={!validDates} onChange={(e) => until(e.target.value)} />
                  </label>
                </div>
                {!validDates && <div className="license-window" role="alert">
                  {firstMinute < lastMinute ? <>
                    Choose dates within every signed license window.
                    <button className="fc-btn fc-btn-secondary fc-btn-sm" type="button"
                      onClick={() => { from(utc(firstMinute * 1000)); until(utc(lastMinute * 1000)) }}>
                      Use full shared window
                    </button>
                  </> : 'No shared license window. Change the recordings in your mix.'}
                </div>}
                {clientBrief && !briefDateValid && <div className="license-window" role="alert">
                  {briefFitsRecordings
                    ? 'The client brief use date is outside these license dates.'
                    : "The client brief use date is outside the selected recordings' license window. Choose recordings that cover it."}
                  {briefFitsRecordings && <button className="fc-btn fc-btn-secondary fc-btn-sm" type="button"
                    onClick={() => fitBriefDates()}>Fit dates to brief</button>}
                </div>}
                <label className="license-recuts">
                  <span className="fc-switch">
                    <input type="checkbox" checked={canCut && recuts} disabled={!canCut}
                      onChange={(e) => toggle(e.target.checked)} />
                    <span className="fc-switch-track" />
                  </span>
                  Allow 6s recuts
                </label>
                {!canCut && <p className="sp-field-hint">{recutBlockedNames.length
                  ? 'Recuts blocked by ' + recutBlockedNames.join(', ') + '.'
                  : recut.blockers[0]}</p>}
              </div>
              <div className="license-payouts">
                <h2>Musician payouts</h2>
                {selected.map((s, i) => {
                  const self = isSelfOwned(s, wallet?.account)
                  const priceText = self ? '0 XLM (Your stem)' : formatXlm(s.grant.minPrice) + ' XLM'
                  return (
                    <div className="sg-pay" data-slot={i} key={s.id}>
                      <RecordingCover stem={s} />
                      <div>
                        <strong>
                          {parts[i]} · {s.title}
                        </strong>
                        <p className="sp-field-hint">
                          {s.artistName} · {s.grant.payee.slice(0, 5)}…{s.grant.payee.slice(-5)}
                        </p>
                      </div>
                      <span className={self ? 'sg-self-price' : 'license-amount'}>{priceText}</span>
                      <ActionDialog
                        label="View terms"
                        title={s.title + ' · ' + s.artistName}
                        description={parts[i] + ' · ' + priceText}
                      >
                        <h3>License period · UTC</h3>
                        <p>
                          {utc(Number(s.grant.validFrom) * 1000).replace('T', ' ')} to{' '}
                          {utc(Number(s.grant.validUntil) * 1000).replace('T', ' ')}
                        </p>
                        <h3>Permissions</h3>
                        <p>{labels.filter((_, k) => s.grant.allowedFlags & (1 << k)).join(', ') || 'None'}</p>
                        <h3>Agreement</h3>
                        <p className="terms-copy">{s.agreement}</p>
                        <h3>Payout address</h3>
                        <code>{s.grant.payee}</code>
                      </ActionDialog>
                    </div>
                  )
                })}
                <PayoutTotal amounts={pricing.slots} total={pricing.overflow ? undefined : pricing.totalStroops}
                  label="Total before network fee" />
                {pricing.selfCount > 0 && pricing.paidCount > 0 && (
                  <p className="sg-self-note">
                    Self-owned {pricing.selfCount === 1 ? 'stem is' : 'stems are'} included at 0 XLM with zero
                    self-transfer.
                  </p>
                )}
                <CheckoutRecovery />
                <button
                  className="fc-btn fc-btn-primary license-pay"
                  disabled={
                    preview ||
                    audioBusy ||
                    !wallet ||
                    !mix ||
                    !!warnings.length ||
                    !validDates ||
                    !briefDateValid ||
                    (!clientBrief && (!campaign.trim() || !client.trim())) ||
                    !!pending
                  }
                  onClick={async () => {
                    if (!wallet || !mix) return
                    wait(true)
                    fail('')
                    try {
                      const { checkout } = await import('./catalog/payment')
                      open(
                        await checkout(
                          wallet,
                          selected,
                          sources,
                          mix,
                          client,
                          campaign,
                          seconds(start),
                          seconds(end),
                          canCut && recuts,
                          clientBrief,
                        ),
                      )
                    } catch (e) {
                      fail(issue(e))
                    } finally {
                      wait(false)
                    }
                  }}
                >
                  <span aria-live="polite">{payLabel}</span>
                </button>
                <p className="sp-field-hint">One Stellar transaction. Test XLM has no cash value.</p>
                {!clientBrief && (!client.trim() || !campaign.trim()) && <p role="status">Enter a client and campaign.</p>}
                {preview && (
                  <p className="sp-field-hint">Open the hosted Studio to connect a wallet.</p>
                )}
                {!wallet && !preview && (
                  <div className="sg-wallet-cta">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      disabled={walletBusy}
                      onClick={() => void connectSession()}
                    >
                      {walletBusy ? 'Activating…' : 'Use Testnet wallet'}
                    </button>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      Connect wallet
                    </button>
                    <span className="sp-field-hint">Playback is free.</span>
                  </div>
                )}
                {pending && (
                  <button className="fc-btn fc-btn-secondary" onClick={() => open(pending)}>
                    Resume pending transaction
                  </button>
                )}
              </div>
            </section>}
          </fieldset>
        )}
        </>}
      </div>
      {view !== 'library' && wallet && (
        <div className="sg-orders">
          <ActionDialog
            label="Recent orders"
            description="Orders for the connected wallet."
            open={ordersOpen}
            onOpenChange={showOrders}
          >
            <div className="action-list">
              {local.map((j) => (
                <p key={j.txHash}>
                  <button
                    className="fc-btn fc-btn-secondary"
                    onClick={() => {
                      showOrders(false)
                      open(j)
                    }}
                  >
                    {j.brief.label} · {j.txHash.slice(0, 10)}
                  </button>
                </p>
              ))}
              {remote
                .filter((r) => !local.some((j) => j.txHash === r.tx_hash))
                .map((r) => (
                  <p key={r.tx_hash}>
                    <a className="fc-btn fc-btn-secondary fc-btn-sm" href={testnetTxUrl(r.tx_hash)}>
                      Ledger {r.ledger}
                    </a>{' '}
                    · Open the original browser for private terms.
                  </p>
                ))}
              {!local.length && !remote.length && <p>No saved orders for this wallet.</p>}
            </div>
          </ActionDialog>
        </div>
      )}
    </>
  )
}

function quickDifference(draft:Draft,order:Journal){
 if(order.stems.some((s,i)=>s.id!==draft.stemIds[i]))return 'Recordings changed'
 const recipe=encodeArrangement(order.mix,0)
 if(encodeArrangement(draft.arrangement,0).some((b,i)=>b!==recipe[i]))return 'Mix edits changed'
 if(!draft.brief)return 'Independent campaign unknown'
 if(draft.brief.campaignId!==order.brief.campaignId)return 'Campaign changed'
 if(draft.brief.recipientId!==order.brief.recipientId)return 'Recipient changed'
 return draft.brief.useAt===order.brief.useAt?'Matches purchased edition':'Intended use changed'
}
