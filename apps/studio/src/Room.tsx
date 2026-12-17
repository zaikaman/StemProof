import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SymbolIcon, IconShieldCheck, IconFolder, IconFile, IconPlay, StudioHeading, SoundField } from '@stemproof/ui'
import './room.css'
import { Welcome } from './welcome/Welcome'
import { startTour } from './welcome/tour'

export function LinkRow({
  href,
  onOpen,
  title,
  detail,
  icon,
}: {
  href: string
  onOpen?: () => void
  title: string
  detail: string
  icon: ReactNode
}) {
  return (
    <a className="room-link" href={href} onClick={e => {
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) onOpen?.()
    }}>
      <span>{icon}</span>
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      <SymbolIcon name="arrow" />
    </a>
  )
}
const tasks = [
  {
    href: '#new',
    guide: {
      title: 'Produce the mix',
      description:
        'Bring drums, bass and keys as three mono WAVs, 48 kHz, 16-bit, up to 30 seconds each. Drafts stay on this device. Payments use test funds.',
    },
    title: 'Create a mix for a client',
    detail: 'Arrange drums, bass and keys, then request each musician’s approval.',
    icon: <IconFolder />,
  },
  {
    href: '#contributor',
    guide: {
      title: 'Play on a track?',
      description:
        'If a producer sent you a request, open it here with your original recording. You can quote a price before signing the final terms.',
    },
    title: 'Approve my recording',
    detail: 'Open a producer’s request, send a quote or sign an offer.',
    icon: <IconFile />,
  },
  {
    href: '#verify',
    guide: {
      title: 'Check a delivery',
      description:
        'Open a private StemProof WAV and choose the client’s campaign. Offline, drop the WAV and Campaign.spcheck together.',
    },
    title: 'Check a mix I received',
    detail: 'Check a WAV against a campaign brief and inspect payments.',
    icon: <IconShieldCheck />,
  },
  {
    href: '#editor',
    guide: {
      title: 'Make a shorter cut',
      description:
        'Bring the original StemProof WAV, brief and independent review files. Check editing rights before choosing six seconds.',
    },
    title: 'Edit a licensed mix',
    detail: 'Create a six-second cut using the original purchase.',
    icon: <SymbolIcon name="edit" />,
  },
  {
    href: '#listen',
    guide: {
      title: 'Which mix can you use?',
      description:
        'Put it to the test. Compare two identical recordings with different licenses. The example includes all the files you need.',
    },
    title: 'Try the example',
    detail: 'Two versions sound identical. Find the one licensed for your campaign.',
    icon: <IconPlay />,
  },
]

let visited = false
function showWelcome(returning: boolean) {
  try {
    const guide = localStorage.getItem('sp-hide-guide')
    return guide === 'restart' || (!returning && guide !== 'yes')
  } catch {
    return !returning && !visited
  }
}

function rememberVisit() {
  visited = true
  try {
    localStorage.setItem('sp-hide-guide', 'yes')
  } catch {
    // Keep the preference for this session when storage is unavailable.
  }
}

export function Room({ recent, returning, inbox }: { recent: ReactNode; returning: boolean; inbox: ReactNode }) {
  const [show, setShow] = useState(() => showWelcome(returning))
  const tour = useRef<ReturnType<typeof startTour> | null>(null)
  const [preview, setPreview] = useState(true)
  const home = useRef<HTMLElement>(null)
  const replay = useRef<HTMLButtonElement>(null)

  function dismiss() {
    setPreview(true)
    setShow(false)
    requestAnimationFrame(() => {
      if (!replay.current) return
      window.scrollTo(0, 0)
      replay.current.focus()
    })
  }

  useLayoutEffect(() => {
    if (!show || !home.current) return
    rememberVisit()
    const guide = startTour(home.current, tasks, dismiss, setPreview)
    tour.current = guide
    return () => {
      guide.destroy()
      tour.current = null
    }
  }, [show])

  return (
    <section className={show ? 'room home-room' : 'home-room studio-home'} ref={home}>
      {show ? (
        <Welcome
          tasks={tasks}
          preview={preview}
          advance={(index) => tour.current?.moveTo(index + 1)}
          dismiss={dismiss}
        />
      ) : (
        <StudioHeading title="Home" artwork="contour">
          {inbox || <p>Work on a recording or check a delivery.</p>}
        </StudioHeading>
      )}
      {!show && <div className="room home-recent">{recent}</div>}
      <div className="home-directory room" hidden={show && preview}>
        <div className="home-task-heading">
          <h2>{show ? 'What would you like to do?' : 'Studio tools'}</h2>
          {!show && (
            <button className="fc-btn fc-btn-secondary fc-btn-sm" ref={replay} onClick={() => setShow(true)}>
              <SymbolIcon name="record" /> Choose a task
            </button>
          )}
        </div>
        <div className="home-tasks">
          {tasks.map((task) =>
            !show && task.href === '#listen' ? (
              <a key={task.href} href={task.href} className="home-comparison">
                <SoundField scene="team" />
                <strong>{task.icon}{task.title}</strong>
                <p>{task.detail}</p>
              </a>
            ) : (
              <LinkRow key={task.href} {...task} />
            ),
          )}
        </div>
      </div>
    </section>
  )
}
