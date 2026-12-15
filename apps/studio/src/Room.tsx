import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SymbolIcon, IconShieldCheck, IconFolder, IconFile, IconPlay } from '@stemproof/ui'
import './room.css'
import { Welcome } from './welcome/Welcome'
import { startTour } from './welcome/tour'

export function LinkRow({
  onSelect,
  href,
  title,
  detail,
  icon,
}: {
  onSelect?: () => void
  href: string
  title: string
  detail: string
  icon: ReactNode
}) {
  return (
    <a
      className="room-link"
      href={href}
      onClick={
        onSelect
          ? (e) => {
              e.preventDefault()
              onSelect()
            }
          : undefined
      }
    >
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
        'Ask for the private StemProof WAV, the client’s brief and independent review files. A regular WAV alone cannot prove a license.',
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
function showWelcome() {
  try {
    return localStorage.getItem('sp-hide-guide') !== 'yes'
  } catch {
    return !visited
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

export function Room({ recent, returning }: { recent: ReactNode; returning: boolean }) {
  const [show, setShow] = useState(() => !returning && showWelcome())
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
    <section className="room home-room" ref={home}>
      {show ? (
        <Welcome
          tasks={tasks}
          preview={preview}
          advance={(index) => tour.current?.moveTo(index + 1)}
          dismiss={dismiss}
        />
      ) : (
        <div className="fc-page-head">
          <h1 className="fc-page-title">Home</h1>
          <button className="fc-btn fc-btn-secondary" ref={replay} onClick={() => setShow(true)}>
            <SymbolIcon name="record" /> Choose a task
          </button>
        </div>
      )}
      {!show && recent}
      <div className="home-directory" hidden={show && preview}>
        <h2>What would you like to do?</h2>
        <div className="home-tasks">
          {tasks.map((task) => (
            <LinkRow key={task.href} {...task} />
          ))}
        </div>
      </div>
    </section>
  )
}
