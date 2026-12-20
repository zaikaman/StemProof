import { registerDraft } from './flush'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  activate, autosaver, newProject, subscribeProjectChanges, type Draft, type Project,
} from './store'

function sameDraft(a: Draft, b: Draft) {
  if (a.clientName !== b.clientName || a.campaignName !== b.campaignName ||
      a.validFrom !== b.validFrom || a.validUntil !== b.validUntil ||
      a.recutsAllowed !== b.recutsAllowed || JSON.stringify(a.brief) !== JSON.stringify(b.brief) ||
      a.stemIds[0] !== b.stemIds[0] || a.stemIds[1] !== b.stemIds[1] || a.stemIds[2] !== b.stemIds[2] ||
      a.arrangement.masterFrames !== b.arrangement.masterFrames ||
      a.arrangement.tracks.length !== b.arrangement.tracks.length) return false
  return a.arrangement.tracks.every((track, index) => {
    const other = b.arrangement.tracks[index]
    return !!other && track.inFrame === other.inFrame && track.outFrame === other.outFrame &&
      track.startFrame === other.startFrame && track.gainQ16 === other.gainQ16 && track.mute === other.mute
  })
}

export function useDraft(draft: Draft | undefined) {
  const [project, setProjectState] = useState<Project | undefined>(undefined)
  const [saver] = useState(autosaver)
  const [storage, setStorage] = useState('Opening local draft…')
  const [conflict, setConflict] = useState<Project | undefined>(undefined)
  const initializing = useRef(false)
  const projectRef = useRef<Project | undefined>(undefined)
  const draftRef = useRef<Draft | undefined>(undefined)
  draftRef.current = draft

  const setProject = useCallback((next: Project | undefined) => {
    if (!next) return
    projectRef.current = next
    saver.track(next)
    setProjectState(next)
    setConflict(undefined)
  }, [saver])

  useEffect(() => {
    if (!draft) return
    const failed = 'Draft not saved. Check browser storage.'
    const currentProject = projectRef.current
    if (!currentProject) {
      if (initializing.current) return
      initializing.current = true
      const initial = newProject('Untitled project', draft)
      void activate(initial).then(() => setProject(initial)).catch(() => setStorage(failed))
      return
    }
    if (sameDraft(draft, currentProject)) {
      saver.cancel(currentProject.id)
      setStorage(previous => previous === 'Opening local draft…' || previous === 'Saving…' ? 'Saved locally' : previous)
      return
    }
    let current = true
    const savedDraft = draft
    setStorage('Saving…')
    saver.schedule(currentProject.id, currentProject.revision, savedDraft, ok => {
      if (!current) return
      if (ok) {
        const base = projectRef.current
        if (base && base.id === currentProject.id) {
          const next = {
            ...base, ...savedDraft, brief: savedDraft.brief ?? null,
            revision: saver.revisionOf(currentProject.id) ?? base.revision + 1,
          }
          projectRef.current = next
          setProjectState(next)
        }
        setStorage('Saved locally')
        setConflict(undefined)
      } else {
        setStorage(failed)
      }
    })
  }, [draft, project?.id, saver, setProject])

  useEffect(() => {
    const flush = () => { void saver.flush().catch(() => setStorage('Draft not saved. Check browser storage.')) }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      flush()
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [saver])

  useEffect(() => subscribeProjectChanges((id, revision) => {
    const current = projectRef.current
    if (!current || current.id !== id) return
    const tracked = saver.revisionOf(id) ?? current.revision
    if (revision > tracked) {
      saver.discard(id)
      setStorage('Another tab saved newer edits.')
      setConflict({ ...current, revision })
    }
  }), [saver])

  const flush = useCallback(async () => {
    await saver.flush()
  }, [saver])

  useEffect(() => registerDraft(flush), [flush])

  return { project, setProject, saver, storage, conflict, setConflict, flush }
}
