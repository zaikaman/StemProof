import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconArrowLeft, IconArrowRight, IconCheck, IconChevronDown, IconMoon, IconSun, IconX } from './Icons'
import { homeHref, Mark } from './site'
import { SleevePrint } from './SleevePrint'
import { StemPractice } from './StemPractice'
import { courses, focusedCourses, rooms, type Course, type Exercise, type TutorialScope } from './lessons'
import type { useTheme } from './theme'
import type { NavItem } from './AppShell'

type Progress = { current?: string; steps: Record<string, number>; visited: Record<string, number[]> }
type View = 'closed' | 'paths' | 'outline' | 'lesson' | 'practice' | 'complete'
const memory = new Map<string, string>()
let entry: string | undefined

// Only a deliberate transition from the homepage should interrupt a first visit.
export function welcomeFromHome(hash: string) {
  entry = hash === '#publish' ? 'publish' : ['#studio', '#marketplace'].includes(hash) ? 'produce' : undefined
}

// Keep reading progress local. Only the active tab follows a lesson across workspace remounts.
function preference(key: string, value?: string, tab = false) {
  if (value === undefined && memory.has(key)) return memory.get(key)
  try {
    const storage = tab ? sessionStorage : localStorage
    if (value === undefined) return storage.getItem(key)
    storage.setItem(key, value)
    memory.delete(key)
  } catch {
    if (value === undefined) return memory.get(key)
    memory.set(key, value)
  }
}

function loadProgress(key: string, paths: Course[]): Progress {
  const steps: Record<string, number> = {}
  const visited: Record<string, number[]> = {}
  try {
    const saved = JSON.parse(preference(key) || '{}')
    for (const { id, lessons } of paths) {
      const step = saved.steps?.[id]
      if (!Number.isInteger(step) || step < 0 || step > lessons.length) continue
      const seen = saved.visited?.[id]
      visited[id] = lessons.flatMap((_, i) => Array.isArray(seen) && seen.includes(i) ? [i] : [])
      steps[id] = step
    }
    if (paths.some(p => p.id === saved.current)) return { steps, visited, current: saved.current }
  } catch { /* Invalid browser preferences start a fresh tutorial. */ }
  return { steps, visited }
}

export function useTutorial(scope: TutorialScope, localView?: NavItem) {
  const paths = scope === 'site' ? courses : [focusedCourses[scope]]
  const key = 'stemproof-tutorial-v1-' + scope
  const [progress, setProgress] = useState(() => loadProgress(key, paths))
  const [course, select] = useState(() => paths.find(p => p.id === (progress.current ?? entry)) ?? paths[0]!)
  const [view, setView] = useState<View>(() => {
    const active = preference(key + '-practice', undefined, true)
    const current = active && active === progress.current && course.lessons[progress.steps[active]!]
    return current && 'room' in current ? 'practice' : 'closed'
  })
  const [welcome, setWelcome] = useState(() => !progress.current && !preference(key + '-seen'))
  const [step, setStep] = useState(() => progress.steps[course.id] ?? 0)
  const [answer, setAnswer] = useState<number>()
  const trigger = useRef<HTMLElement | null>(null)

  function dismiss() {
    preference(key + '-seen', '1')
    setWelcome(false)
  }

  function show(next: View) {
    if (view === 'closed' && next !== 'closed') trigger.current = document.activeElement as HTMLElement
    if (next === 'practice' && localView && !localView.active) localView.onClick?.()
    preference(key + '-practice', next === 'practice' ? course.id : '', true)
    setView(next)
    if (next === 'closed') requestAnimationFrame(() => {
      const element = trigger.current
      if (element?.isConnected && element !== document.body && element.getClientRects().length) element.focus()
      else document.querySelector<HTMLElement>('.fc-topbar [data-help]')?.focus()
    })
  }

  function go(index: number) {
    const { id, lessons } = course
    const latest = loadProgress(key, paths)
    const visited = new Set(latest.visited[id])
    const finished = index === lessons.length
    if (!finished) visited.add(index)
    const missed = lessons.findIndex((_, i) => !visited.has(i))
    const updated = { current: id, steps: { ...latest.steps, [id]: finished && missed >= 0 ? missed : index },
      visited: { ...latest.visited, [id]: [...visited] } }
    preference(key, JSON.stringify(updated))
    setProgress(updated)
    setStep(index)
    setAnswer(undefined)
    show(finished ? 'complete' : 'lesson')
  }

  function open() {
    dismiss()
    show(scope === 'site' ? 'paths' : 'outline')
  }

  useEffect(() => {
    if (scope !== 'site') return
    if (entry && welcome) open()
    entry = undefined
    function requested() {
      if (location.hash !== '#listen?tutorial') return
      history.replaceState(history.state, '', '#listen')
      open()
    }
    requested()
    window.addEventListener('hashchange', requested)
    return () => window.removeEventListener('hashchange', requested)
  }, [scope])

  return { scope, paths, course, progress, select, step, answer, setAnswer, go, open, view, show, welcome, dismiss, localView }
}

type TutorialState = ReturnType<typeof useTutorial>

export function TutorialLink({ tutorial, compact = false, closeMenu }: { tutorial: TutorialState; compact?: boolean; closeMenu: () => void }) {
  const { progress, paths, open, welcome, dismiss } = tutorial
  const resume = paths.find(p => p.id === progress.current)
  const inProgress = resume && progress.steps[resume.id]! < resume.lessons.length
  return <div className="tu-invite">
    <button type="button" onClick={() => { closeMenu(); open() }} aria-haspopup="dialog" title="StemProof tutorials" aria-label={compact ? 'Tutorials' : undefined}>
      <span className="tu-book" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14" />
      </svg></span>
      {!compact && <span>{inProgress ? 'Resume tutorial' : 'Tutorials'}
        {welcome && <small>Choose a guided tour</small>}
      </span>}
    </button>
    {welcome && !compact && <button type="button" aria-label="Dismiss welcome" onClick={dismiss}><IconX size={14} /></button>}
  </div>
}

function visible(selector: string) {
  for (const query of selector.split(', ')) {
    const match = Array.from(document.querySelectorAll<HTMLElement>(query))
      .find(node => node.getClientRects().length && !node.closest('[inert], [hidden]'))
    if (match) return match
  }
}

function Practice({ lesson, tutorial }: { lesson: Exercise & { title: string }; tutorial: TutorialState }) {
  const { course, step, show, go, scope } = tutorial
  const [feedback, setFeedback] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [folded, fold] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const [hash, setHash] = useState(location.hash)
  const here = scope === 'site' ? hash.split('?')[0] === roomHash(lesson) : tutorial.localView?.active ?? true
  const localPreview = scope === 'site' && location.protocol === 'file:' &&
    ['supervisor', 'studio', 'marketplace', 'library', 'publish', 'dashboard'].includes(lesson.room)

  useEffect(() => {
    const changed = () => setHash(location.hash)
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])

  useEffect(() => {
    if (!here || folded) return
    let target: HTMLElement | undefined
    let frame = 0
    let first = true
    const refresh = () => {
      frame = 0
      const next = visible(lesson.target)
      if (target !== next) {
        target?.removeAttribute('data-guided')
        target = next
        if (target) setUnavailable(false)
        target?.setAttribute('data-guided', '')
        if (target && first) {
          first = false
          target.scrollIntoView({ block: 'center', behavior: 'instant' })
        }
      }
      const check = lesson.observed
      setFeedback(check && visible(check[0]) ? check[1] : '')
    }
    const update = () => { if (!frame) frame = requestAnimationFrame(refresh) }
    const observer = new MutationObserver(update)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-pressed', 'aria-expanded', 'data-selected', 'class'] })
    document.addEventListener('input', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('input', update)
      window.removeEventListener('resize', update)
      target?.removeAttribute('data-guided')
    }
  }, [lesson, here, folded])

  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])

  return <aside ref={panel} tabIndex={-1} className="tu-practice" aria-label="Tutorial practice"
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); show('closed') } }}>
    <div>
      <div className="tu-row">
        <button type="button" className="tu-fold" aria-expanded={!folded} onClick={() => fold(!folded)}>
          <IconChevronDown size={16} />{step + 1}/{course.lessons.length} · {lesson.title}
        </button>
        <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon" aria-label="Pause tutorial" onClick={() => show('closed')}><IconX size={16} /></button>
      </div>
      {!folded && <>
        <p>{lesson.stems ? 'Play a recording’s cover to hear its part. Return to Lesson to solo each Northstar stem.' : lesson.action}</p>
        {here && localPreview && <p>Local preview. Open the hosted workspace for the live catalog, Supervisor, wallet and checkout.</p>}
        <div className="tu-row tu-tools">
          <span role="status">{here && (unavailable ? 'This control is unavailable. Check the lesson for prerequisites.' : feedback)}</span>
          {!here && (tutorial.localView ?
            <button type="button" className="fc-btn fc-btn-secondary" onClick={tutorial.localView.onClick}>Open {rooms[lesson.room]}</button> :
            <a className="fc-btn fc-btn-secondary" href={roomHref(lesson)}>Open {rooms[lesson.room]}</a>)}
          {here && <button type="button" className="fc-btn fc-btn-secondary" onClick={() => {
            const target = visible(lesson.target)
            if (!target) return setUnavailable(true)
            target.scrollIntoView({ block: 'center', behavior: 'instant' })
            const focusable = 'button:enabled, input:enabled:not([type=hidden]), textarea:enabled, summary, a[href], [tabindex]'
            const control = target.matches(focusable) ? target :
              target.closest('label')?.control ?? target.querySelector<HTMLElement>(focusable)
            control?.focus({ preventScroll: true })
          }}>Find control</button>}
          <button type="button" className="fc-btn fc-btn-secondary" onClick={() => show('lesson')}>Lesson</button>
          <button type="button" className="fc-btn fc-btn-primary" onClick={() => go(step + 1)}>Next <IconArrowRight size={15} /></button>
        </div>
      </>}
    </div>
  </aside>
}

function roomHash(lesson: Exercise) {
  return '#' + (lesson.room === 'recut' ? 'editor' : lesson.room)
}

function roomHref(lesson: Exercise) {
  const standalone = document.querySelector('meta[name="stemproof-root"]')
  const root = standalone && ['listen', 'verify'].includes(lesson.room) ? homeHref : ''
  return root + roomHash(lesson)
}

function ProgressBar({ count, step }: { count: number; step: number }) {
  return <div className="tu-progress" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <i key={i} data-filled={i <= step} />)}
  </div>
}

function TutorialDialog({ tutorial, appearance }: { tutorial: TutorialState; appearance: ReturnType<typeof useTheme> }) {
  const { paths, progress, scope, course, step, go, answer, setAnswer, view, show, select } = tutorial
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const saved = progress.steps[course.id]
  const total = course.lessons.length
  const lesson = course.lessons[step]
  const close = () => show('closed')
  const outline = () => show('outline')
  const back = () => {
    if (view === 'lesson') return step ? go(step - 1) : outline()
    if (scope === 'site' && view !== 'paths') return show('paths')
    close()
  }
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useLayoutEffect(() => {
    dialog.current!.scrollTop = 0
    heading.current?.focus({ preventScroll: true })
  }, [view, step])
  const label = view === 'paths' ? 'What would you like to do?' : view === 'complete' ? (saved === total ? 'Tutorial complete' : 'Practice complete') :
    view === 'outline' ? course.title : lesson?.title
  const action = saved === total ? 'Replay tutorial' : saved !== undefined ? 'Resume tutorial' : 'Start tutorial'

  return createPortal(<dialog ref={dialog} className="tu-dialog" aria-labelledby="tu-heading"
    onCancel={e => { e.preventDefault(); close() }}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
    <div className="tu-stage">
      <header>
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-icon" aria-label="Back" onClick={back}><IconArrowLeft size={18} /></button>
        {view === 'lesson' ? <ProgressBar count={total} step={step} /> :
          <span className="tu-brand"><Mark /> StemProof</span>}
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-icon" aria-label="Toggle tutorial color theme" onClick={appearance.toggle}>
          {appearance.theme === 'light' ? <IconMoon size={16} /> : <IconSun size={16} />}
        </button>
      </header>
      <section className="tu-card">
        <div className="tu-row">
          <span className="tu-caption">{view === 'paths' ? 'StemProof tutorials' : view === 'outline' ? total + ' lessons' :
            view === 'complete' ? course.title : 'Step ' + (step + 1) + ' of ' + total + (lesson && 'room' in lesson ? ' · ' + rooms[lesson.room] : ' · Practice question')}</span>
          <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon" aria-label="Close tutorial" onClick={close}><IconX size={17} /></button>
        </div>
        <h2 ref={heading} id="tu-heading" tabIndex={-1}>{label}</h2>
        {view === 'paths' && <>
          <div className="tu-options" role="radiogroup" aria-labelledby="tu-heading">
            {paths.map(path => {
              const position = progress.steps[path.id]
              return <label className="tu-option" key={path.id}>
                <input type="radio" name="tutorial" checked={course === path} onChange={() => select(path)} />
                <span><strong>{path.title}</strong><small>{path.description}</small>
                  {position !== undefined && <small className="tu-state">{position === path.lessons.length ? 'Completed' : 'Resume at step ' + (position + 1)}</small>}
                </span>
                <SleevePrint id={path.id} />
              </label>
            })}
          </div>
          <footer><button type="button" className="tu-text" onClick={close}>Skip for now</button>
            <button type="button" className="fc-btn fc-btn-primary" onClick={outline}>Next <IconArrowRight size={17} /></button>
          </footer>
        </>}
        {view === 'outline' && <>
          <p>{course.description} Practice in the app or read along without taking any actions.</p>
          <div className="tu-row tu-start">
            <button type="button" className="tu-text" onClick={back}>{scope === 'site' ? 'All paths' : 'Close'}</button>
            <button type="button" className="fc-btn fc-btn-primary" onClick={() => go(saved === total ? 0 : saved ?? 0)}>{action} <IconArrowRight size={16} /></button>
          </div>
          <ol className="tu-index">
            {course.lessons.map((item, i) => <li key={item.title}>
              <button type="button" onClick={() => go(i)} aria-current={saved === i ? 'step' : undefined}>
                <span>{i + 1}</span>{item.title}
                {saved === i ? <small>Resume</small> : progress.visited[course.id]?.includes(i) &&
                  <small aria-label="Visited"><IconCheck size={15} /></small>}
              </button>
            </li>)}
          </ol>
        </>}
        {view === 'lesson' && lesson && <>
          {'room' in lesson ? <>
            <p className="tu-lead">{lesson.action}</p>
            {import.meta.env.MODE !== 'offline' && lesson.stems && <StemPractice />}
            <div className="tu-notes">{lesson.tips.map(tip => <p key={tip}>{tip}</p>)}</div>
            {lesson.room === 'review' && scope === 'site' && <p className="tu-try">For hands-on practice, choose Tutorial inside your private review link.</p>}
            {(lesson.room !== 'review' || scope === 'review') && <button type="button" className="fc-btn fc-btn-secondary tu-try" onClick={() => {
              show('practice')
              if (scope === 'site' && location.hash.split('?')[0] !== roomHash(lesson)) location.href = roomHref(lesson)
            }}>Show in {rooms[lesson.room]} <IconArrowRight size={16} /></button>}
          </> : <>
            <p className="tu-lead">{lesson.question}</p>
            <div className="tu-options">
              {lesson.choices.map(([choice], i) => <button type="button" key={choice} className="tu-option"
                aria-pressed={answer === i} onClick={() => setAnswer(i)}>{choice}</button>)}
            </div>
            <p className="tu-answer" role="status" data-correct={answer === lesson.answer}>
              {answer !== undefined && lesson.choices[answer]?.[1]}
            </p>
          </>}
          <footer><button type="button" className="tu-text" onClick={outline}>All lessons</button>
            <button type="button" className="fc-btn fc-btn-primary" disabled={'question' in lesson && lesson.answer !== answer}
              onClick={() => go(step + 1)}>{step + 1 === total ? 'Finish' : 'Next'} <IconArrowRight size={16} /></button>
          </footer>
        </>}
        {view === 'complete' && <>
          <div className="tu-finished"><IconCheck size={24} /> Practice question answered</div>
          <p>{course.takeaway}</p>
          <footer><button type="button" className="tu-text" onClick={back}>{scope === 'site' ? 'All paths' : 'Close'}</button>
            {saved !== undefined && saved < total ?
              <button type="button" className="fc-btn fc-btn-primary" onClick={() => go(saved)}>Continue at step {saved + 1}</button> :
              <button type="button" className="fc-btn fc-btn-primary" onClick={scope === 'site' ? close : outline}>{scope === 'site' ? 'Done' : 'Review lessons'}</button>}
          </footer>
        </>}
      </section>
    </div>
  </dialog>, document.body)
}

export function Tutorial({ tutorial, appearance }: { tutorial: TutorialState; appearance: ReturnType<typeof useTheme> }) {
  if (tutorial.view === 'closed') return null
  if (tutorial.view === 'practice') {
    const lesson = tutorial.course.lessons[tutorial.step]
    return lesson && 'room' in lesson ? <Practice lesson={lesson} tutorial={tutorial} /> : null
  }
  return <TutorialDialog tutorial={tutorial} appearance={appearance} />
}
