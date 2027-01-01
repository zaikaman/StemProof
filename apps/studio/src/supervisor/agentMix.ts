import { duration, type Session } from '../audio/arrange'
import { requiredEdits } from '../catalog/editions'
import { assetSymbolFor, type AssetSymbol } from '../orders/money'
import type { AgentFetch, PendingCheckout } from './agentClient'
import type { Listing } from '../catalog/arrangement'
import { optionAsset } from './selection'

export type AgentStem = {
  id: string
  smartAccount: string
  source: string
  state: string
  title: string
  artist: string
  flags: number
  until: number
  frames: number
  price: string
  txHash: string
}

export type AgentMix = {
  projectId?: string
  id: string
  wallet: string
  smartAccount: string
  sources: string[]
  tracks: Session['tracks']
  clips: Session['clips']
  created: number
}

export type AgentLibrarySnapshot = {
  stems: AgentStem[]
  pendingCheckouts: PendingCheckout[]
}

const pendingLibraries = new WeakMap<AgentFetch, Promise<AgentLibrarySnapshot>>()

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function fetchAgentLibrary(fetcher: AgentFetch): Promise<AgentLibrarySnapshot> {
  try {
    const res = await fetcher('/api/v4/agent-pay/library')
    if (!res.ok) throw Error('Could not confirm prior purchases. Refresh Library before paying.')
    const data = (await res.json()) as { stems?: AgentStem[]; pendingCheckouts?: PendingCheckout[] }
    return {
      stems: Array.isArray(data.stems) ? data.stems : [],
      pendingCheckouts: Array.isArray(data.pendingCheckouts) ? data.pendingCheckouts : [],
    }
  } finally {
    pendingLibraries.delete(fetcher)
  }
}

export async function loadAgentLibrary(fetcher: AgentFetch, signal: AbortSignal): Promise<AgentLibrarySnapshot> {
  signal.throwIfAborted()
  let pending = pendingLibraries.get(fetcher)
  if (!pending) {
    pending = fetchAgentLibrary(fetcher)
    pendingLibraries.set(fetcher, pending)
  }
  return raceAbort(pending, signal)
}

export async function loadStems(fetcher: AgentFetch, signal: AbortSignal): Promise<AgentStem[]> {
  return (await loadAgentLibrary(fetcher, signal)).stems
}

export function findPendingCheckout(
  rows: readonly Listing[],
  pendingCheckouts: readonly PendingCheckout[],
  smartAccount: string,
  nowMs = Date.now(),
): PendingCheckout | undefined {
  const rowSources = new Set(rows.map((r) => r.grant.source))
  const rowTitles = new Set(rows.map((r) => r.title))
  return pendingCheckouts.find((checkout) => {
    if (checkout.smartAccount !== smartAccount) return false
    const expiresMs = Date.parse(checkout.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return false
    if (checkout.sources.length > 0) {
      return checkout.sources.some((source) => rowSources.has(source))
    }
    return Boolean(checkout.stemId && rowTitles.has(checkout.stemId))
  })
}

export function x402BlockReason(
  row: Listing,
  account?: string,
  accountAssetSymbol?: AssetSymbol,
): string {
  const stemAsset = assetSymbolFor(row.grant)
  if (!row.seeded || (account && row.grant.payee === account)) {
    return 'Agent checkout requires public Testnet demo recordings.'
  }
  if (accountAssetSymbol && stemAsset !== accountAssetSymbol) {
    return `${row.title} is priced in ${stemAsset}, but this agent account uses ${accountAssetSymbol}. Use Build and review licenses instead.`
  }
  if (row.grant.asset && row.grant.asset !== row.grant.nativeSac) {
    return `Agent checkout supports classic XLM demo recordings only. Use Build and review licenses for ${row.title}.`
  }
  if (row.grant.payeeMuxId != null) {
    return `Agent checkout does not support routed W-address payouts yet. Use Build and review licenses for ${row.title}.`
  }
  if (row.grant.pqKeyId != null) {
    return `Agent checkout does not support post-quantum grants yet. Use Build and review licenses for ${row.title}.`
  }
  if ((row.grant.allowedFlags & 3) !== 3 || (row.grant.allowedFlags & 128) !== 0) {
    return `${row.title} requires manual approval before licensing.`
  }
  return ''
}

export function quoteMix(
  rows: Listing[],
  session: Session,
  stems: AgentStem[],
  smartAccount: string,
  context?: { account?: string | undefined; accountAssetSymbol?: AssetSymbol | undefined },
) {
  const prior = stems.filter(s => s.smartAccount === smartAccount)
  const asset = optionAsset(rows)
  const due: Listing[] = []
  const reused: string[] = []
  const single: string[] = []
  let clips = session.clips
  let blocked = asset === 'MIXED'
    ? 'Mixed currencies (XLM and USDC). Swap recordings so every stem uses one currency.'
    : ''
  rows.forEach((row, index) => {
    const paid = prior.find(s => s.source === row.grant.source)
    if (!paid) {
      if (!blocked && (requiredEdits(session, index, row.frames) & ~row.grant.allowedFlags)) {
        blocked = row.title + ' does not allow these edits.'
      }
      if (!blocked) {
        blocked = x402BlockReason(row, context?.account, context?.accountAssetSymbol)
      }
      due.push(row)
      return
    }
    reused.push(row.title)
    if (paid.state !== 'approved' || paid.until <= Date.now() / 1000) {
      if (asset !== 'MIXED') {
        blocked = paid.state === 'verifying' ? 'Payment received. Check Library for verification.' :
          row.title + ' has a previous purchase that needs review. No new payment will be made.'
      }
      return
    }
    if (!(paid.flags & 256) && clips.filter(c => c.source === index).length > 1) {
      const first = clips.find(c => c.source === index)
      clips = clips.filter(c => c.source !== index || c === first)
      single.push(row.title)
    }
    if (asset !== 'MIXED' && (requiredEdits({ ...session, clips }, index, row.frames) & ~paid.flags)) {
      blocked = row.title + ' does not allow these edits.'
    }
  })
  if (asset !== 'MIXED' && duration({ clips }) !== duration(session)) {
    blocked = 'The current licenses cannot cover this duration. Add a track that allows repeats.'
  }
  const assetSymbol = asset === 'MIXED' ? undefined : asset
  const total = assetSymbol ? due.reduce((sum, row) => sum + BigInt(row.grant.minPrice), 0n) : 0n
  return { due, reused, single, blocked, clips, total, assetSymbol }
}
