import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconArrowLeft, IconArrowRight, IconCheck, IconChevronDown, IconX } from './Icons'
import { homeHref } from './site'
import { StemPractice } from './StemPractice'
import { courses, rooms, type Room, type Lesson, type TutorialScope } from './lessons'
import type { NavItem } from './AppShell'
import { useSpotlight } from './useSpotlight'

const memory = new Map<string, string>()
let entry = false

// Only a deliberate transition from the homepage should interrupt a first visit.
export function welcomeFromHome(hash: string) {
  entry = ['#publish', '#studio', '#marketplace'].includes(hash)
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

type Stop = { room: Room; index: number }
const tours = courses.flatMap(course => {
  const sections = new Map<Room, Lesson[]>()
  let room: Room | undefined
  for (const lesson of course.lessons) {
    if ('room' in lesson) room = lesson.room
    if (!room) continue
    if (!sections.has(room)) sections.set(room, [])
    sections.get(room)!.push(lesson)
  }
  return Array.from(sections, ([room, lessons], i) => ({
    course, room, lessons, next: Array.from(sections.keys())[i + 1],
  }))
})

function currentRoom(scope: TutorialScope): Room {
  if (scope !== 'site') return scope
  const name = location.hash.slice(1).split('?')[0]
  if (name === 'editor') return 'recut'
  if (name === 'brief') return 'verify'
  return tours.find(t => t.room !== 'review' && t.room === name)?.room ?? 'studio'
}

function roomHref(room: Room) {
  const standalone = document.querySelector('meta[name="stemproof-root"]')
  const root = standalone && ['listen', 'verify', 'developers'].includes(room) ? homeHref : ''
  return root + '#' + (room === 'recut' ? 'editor' : room)
}

function savedStep(key: string, room: Room) {
  const raw = preference(key + '-' + room)
  const index = Number(raw)
  return raw && Number.isInteger(index) && tours.find(t => t.room === room)?.lessons[index] ? index : undefined
}

export function useTutorial(scope: TutorialScope, localView?: NavItem) {
  const key = 'stemproof-tour-v2-' + scope
  const [route, setRoute] = useState(() => currentRoom(scope))
  const room = scope === 'recut' && localView && !localView.active ? 'studio' : route
  const [stop, setStop] = useState<Stop | undefined>(() => {
    if (preference(key + '-active', undefined, true) === room)
      return { room, index: savedStep(key, room) ?? 0 }
  })
  const [welcome, setWelcome] = useState(() => !preference(key + '-seen'))
  const trigger = useRef<HTMLElement | null>(null)

  function dismiss() {
    preference(key + '-seen', '1')
    setWelcome(false)
  }

  function go(destination: Room, index = 0) {
    preference(key + '-' + destination, String(index))
    preference(key + '-active', destination, true)
    setStop({ room: destination, index })
    if (scope === 'site' && destination !== currentRoom(scope)) location.href = roomHref(destination)
  }

  function open() {
    trigger.current = document.activeElement as HTMLElement
    dismiss()
    go(room, savedStep(key, room))
  }

  function close(finish = false) {
    if (finish) preference(key + '-' + room, 'done')
    preference(key + '-active', '', true)
    setStop(undefined)
    requestAnimationFrame(() => {
      const el = trigger.current
      if (el?.isConnected && el !== document.body && el.getClientRects().length) el.focus({ preventScroll: true })
      else document.querySelector<HTMLElement>('.fc-topbar [data-help]')?.focus({ preventScroll: true })
    })
  }

  useEffect(() => {
    if (scope !== 'site') return
    if (entry && welcome) open()
    entry = false
    function changed() {
      const here = currentRoom(scope)
      setRoute(here)
      if (location.hash === '#listen?tutorial') {
        history.replaceState(history.state, '', '#listen')
        dismiss()
        go('listen', savedStep(key, 'listen'))
      } else if (preference(key + '-active', undefined, true) !== here) {
        preference(key + '-active', '', true)
        setStop(undefined)
      }
    }
    changed()
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [scope])

  return { scope, room, stop, go, open, close, welcome, dismiss, inProgress: savedStep(key, room) !== undefined }
}

type TutorialState = ReturnType<typeof useTutorial>

export function TutorialLink({ tutorial, compact = false, closeMenu }: { tutorial: TutorialState; compact?: boolean; closeMenu: () => void }) {
  const { inProgress, open, welcome, dismiss } = tutorial
  return <div className="tu-invite">
    <button type="button" onClick={() => { closeMenu(); open() }} aria-haspopup="dialog" title="StemProof tutorials" aria-label={compact ? 'Tutorials' : undefined}>
      <span className="tu-book" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14" />
      </svg></span>
      {!compact && <span>{inProgress ? 'Resume tutorial' : 'Tutorials'}
        {welcome && <small>Take a guided tour</small>}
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

// Re-evaluate controls after uploads, tab switches, checkout dialogs and lazy mounts.
// A missing optional step should never point to an unrelated control.
function useTargets(room: Room, lessons: Lesson[], index: number, go: TutorialState['go']) {
  const [snapshot, setSnapshot] = useState<{ target: HTMLElement | undefined; available: number[]; feedback: string }>({
    target: undefined, available: [], feedback: '',
  })
  useLayoutEffect(() => {
    let frame = 0
    let entered = false
    const lesson = lessons[index]!
    const panel = 'room' in lesson ? lesson.panel : room === 'listen' ? 2 : undefined
    function refresh() {
      frame = 0
      if (panel !== undefined) {
        const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.demo-steps button'))
        const selected = tabs.findIndex(tab => tab.getAttribute('aria-pressed') === 'true')
        if (selected >= 0 && selected !== panel) {
          if (!entered) tabs[panel]?.click()
          else go(room, lessons.findIndex(item => 'room' in item && item.panel === selected))
          return
        }
        entered = selected === panel
      }
      const modal = visible('dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"]')
      const targets = lessons.map(item => 'room' in item ? visible(item.target) : undefined)
      const available = lessons.flatMap((item, i) => !('room' in item) || !item.optional || targets[i] ? [i] : [])
      if (!modal && !available.includes(index) && targets.some(Boolean)) {
        go(room, available.find(i => i > index && targets[i]) ?? available.find(i => targets[i])!)
        return
      }
      const check = 'room' in lesson && lesson.observed
      const feedback = check && visible(check[0]) ? check[1] : ''
      const control = 'room' in lesson ? targets[index] : targets.filter(Boolean).at(-1)
      const loading = !control && visible('main .sp-page-skeleton[aria-busy="true"]')
      // On short landscape displays the record artwork is taller than the space above the controls.
      const cue = innerHeight < 560 && control?.matches('.demo-track') ? control.querySelector<HTMLElement>('.demo-cue') : null
      const target = modal || loading ? undefined : cue ?? control
        ?? visible('main [role="alert"], main .studio-heading h1, main h1, .fc-topbar-title, .fc-topbar [data-help]')
      setSnapshot(prev => prev.target === target && prev.feedback === feedback && prev.available.join() === available.join()
        ? prev : { target, available, feedback })
    }
    function queue() { if (!frame) frame = requestAnimationFrame(refresh) }
    const observer = new MutationObserver(queue)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-busy', 'data-loaded', 'aria-pressed', 'aria-expanded', 'data-state', 'data-selected', 'data-playing', 'class'] })
    document.addEventListener('input', queue)
    window.addEventListener('resize', queue)
    refresh()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('input', queue)
      window.removeEventListener('resize', queue)
    }
  }, [room, index, lessons])
  return snapshot
}

function Walkthrough({ tutorial, stop }: { tutorial: TutorialState; stop: Stop }) {
  const { room, index } = stop
  const { scope, close, go } = tutorial
  const { lessons, next, course } = tours.find(t => t.room === room)!
  const lesson = lessons[index]!
  const { target, available, feedback } = useTargets(room, lessons, index, go)
  const local = location.protocol === 'file:' && scope === 'site'
  const [answer, setAnswer] = useState<number>()
  const [tips, setTips] = useState(false)
  const popover = useRef<HTMLDivElement>(null)
  const position = available.indexOf(index)
  const after = available[position + 1]
  const destination = scope === 'site' && after === undefined ? next : undefined
  const final = after === undefined && !destination

  useSpotlight(target, popover, close)
  useLayoutEffect(() => {
    setAnswer(undefined)
    setTips(false)
    popover.current?.focus({ preventScroll: true })
    popover.current?.querySelector('.tu-content')?.scrollTo(0, 0)
  }, [lesson])

  useLayoutEffect(() => {
    const content = popover.current?.querySelector('.tu-content')
    if (!content) return
    if (answer !== undefined) {
      const section = content.querySelector<HTMLElement>('[role="status"]')
      if (section) content.scrollTop += section.getBoundingClientRect().top - content.getBoundingClientRect().top - 8
    } else content.scrollTop = 0
  }, [tips, answer])

  if (!target || position < 0) return null
  return createPortal(<div ref={popover} className="tu-pop" tabIndex={-1} role="dialog"
    aria-labelledby="tu-title" aria-describedby={tips ? 'tu-tips' : 'tu-action'}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || (event.target as Element).closest('input, select')) return
      const to = event.key === 'ArrowRight' ? after : event.key === 'ArrowLeft' ? available[position - 1] : undefined
      if (to === undefined) return
      event.preventDefault()
      event.stopPropagation()
      go(room, to)
    }}>
    <header className="tu-header">
      <div className="tu-row tu-head">
        <label className="tu-jump" title="Switch tours or jump to a step">
          {rooms[room]} tour <IconChevronDown size={14} />
          <select aria-label="Jump to a tutorial step" value={room + '/' + index}
            onChange={e => {
              const [name, step] = e.target.value.split('/')
              go(name as Room, Number(step))
            }}>
            <optgroup label={rooms[room]}>
              {available.map(i => <option key={i} value={room + '/' + i}>{lessons[i]!.title}</option>)}
            </optgroup>
            {scope === 'site' && <optgroup label="Other tours">
              {tours.filter(t => t.room !== room && t.room !== 'review').map(t =>
                <option key={t.room} value={t.room + '/0'}>{rooms[t.room]} · {t.course.title}</option>)}
            </optgroup>}
          </select>
        </label>
        <span className="tu-count">{position + 1} / {available.length}</span>
        <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon" aria-label="Pause tutorial" onClick={() => close()}><IconX size={16} /></button>
      </div>
      <div className="tu-progress" aria-hidden="true">{available.map((i, j) => <i key={i} data-filled={j <= position} />)}</div>
    </header>
    <div className="tu-content">
      <div aria-live="polite" aria-atomic="true">
        <h2 id="tu-title">{lesson.title}</h2>
        <p id="tu-action" hidden={tips}>{'room' in lesson ? lesson.action : lesson.question}</p>
        {!tips && local && ['marketplace', 'dashboard', 'library', 'supervisor', 'publish'].includes(room) &&
          <p className="tu-local">Open the hosted workspace for live listings, wallets and checkout.</p>}
      </div>
      {'room' in lesson ? <>
        {!tips && feedback && <p className="tu-feedback" role="status">{feedback}</p>}
        {tips && <div id="tu-tips" className="tu-tips">
          {lesson.tips.map(tip => <p key={tip}>{tip}</p>)}
          {import.meta.env.MODE !== 'offline' && lesson.stems && <StemPractice />}
        </div>}
      </> : <>
        <div className="tu-choices">{lesson.choices.map(([choice], i) =>
          <button key={i} type="button" aria-pressed={answer === i} onClick={() => setAnswer(i)}>{choice}</button>)}</div>
        <p role="status" className={answer === lesson.answer ? 'tu-feedback' : undefined}>
          {answer !== undefined && (lesson.choices[answer]![1] + (answer === lesson.answer ? ' ' + course.takeaway : ''))}
        </p>
      </>}
    </div>
    <footer className="tu-row">
      {'room' in lesson && <button type="button" className="tu-tip-toggle" aria-expanded={tips} onClick={() => setTips(!tips)}>
        Tips <IconChevronDown size={14} /></button>}
      {position > 0 && <button type="button" className="fc-btn fc-btn-secondary fc-btn-icon" aria-label="Back"
        onClick={() => go(room, available[position - 1])}><IconArrowLeft size={16} /></button>}
      <button type="button" className="fc-btn fc-btn-primary" disabled={'question' in lesson && lesson.answer !== answer}
        onClick={() => final ? close(true) : go(destination || room, after)}>
        {final ? <>Finish <IconCheck size={16} /></> : <>{destination ? rooms[destination] : 'Next'} <IconArrowRight size={16} /></>}
      </button>
    </footer>
  </div>, document.body)
}

export function Tutorial({ tutorial }: { tutorial: TutorialState }) {
  const { stop, room } = tutorial
  return stop?.room === room ? <Walkthrough key={room} tutorial={tutorial} stop={stop} /> : null
}
