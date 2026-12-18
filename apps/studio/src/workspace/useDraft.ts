import { useEffect, useRef, useState } from 'react'
import { activate, autosaver, newProject, type Draft, type Project } from './store'

export function useDraft(draft: Draft | undefined) {
  const [project, setProject] = useState<Project>()
  const [saver] = useState(autosaver)
  const [storage, setStorage] = useState('Opening local draft…')
  const initializing = useRef(false)
  useEffect(() => {
    if (!draft) return
    const failed = 'Draft not saved. Check browser storage.'
    if (!project) {
      if (initializing.current) return
      initializing.current = true
      const initial = newProject('Untitled project', draft)
      void activate(initial).then(() => setProject(initial)).catch(() => setStorage(failed))
      return
    }
    let current = true
    setStorage('Saving…')
    saver.schedule(project.id, draft, ok => {
      if (current) setStorage(ok ? 'Saved locally' : failed)
    })
    return () => { current = false }
  }, [draft, project, saver])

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
  return { project, setProject, saver, storage }
}
