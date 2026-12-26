import { duration, type Session } from '../audio/arrange'
import { requiredEdits } from '../catalog/editions'
import type { AgentFetch } from './agentClient'
import type { Listing } from '../catalog/arrangement'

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

export async function loadStems(fetcher: AgentFetch, signal: AbortSignal): Promise<AgentStem[]> {
  const res = await fetcher('/api/v4/agent-pay/library', { signal })
  if (!res.ok) throw Error('Could not confirm prior purchases. Refresh Library before paying.')
  return (await res.json()).stems
}

export function quoteMix(rows: Listing[], session: Session, stems: AgentStem[], smartAccount: string) {
  const prior = stems.filter(s => s.smartAccount === smartAccount)
  const due: Listing[] = []
  const reused: string[] = []
  const single: string[] = []
  let clips = session.clips
  let blocked = ''
  rows.forEach((row, index) => {
    const paid = prior.find(s => s.source === row.grant.source)
    if (!paid) {
      if (requiredEdits(session, index, row.frames) & ~row.grant.allowedFlags) {
        blocked = row.title + ' does not allow these edits.'
      }
      due.push(row)
      return
    }
    reused.push(row.title)
    if (paid.state !== 'approved' || paid.until <= Date.now() / 1000) {
      blocked = paid.state === 'verifying' ? 'Payment received. Check Library for verification.' :
        row.title + ' has a previous purchase that needs review. No new payment will be made.'
      return
    }
    if (!(paid.flags & 256) && clips.filter(c => c.source === index).length > 1) {
      const first = clips.find(c => c.source === index)
      clips = clips.filter(c => c.source !== index || c === first)
      single.push(row.title)
    }
    if (requiredEdits({ ...session, clips }, index, row.frames) & ~paid.flags) {
      blocked = row.title + ' does not allow these edits.'
    }
  })
  if (duration({ clips }) !== duration(session)) blocked = 'The current licenses cannot cover this duration. Add a track that allows repeats.'
  return { due, reused, single, blocked, clips, total: due.reduce((sum, row) => sum + BigInt(row.grant.minPrice), 0n) }
}
