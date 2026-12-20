import type { Session } from '../audio/arrange'

type Layout = Pick<Session, 'clips' | 'tracks'>
export function Overview({ session, selected, span = 0 }: { session: Layout; selected?: number; span?: number }) {
  const height = Math.max(session.tracks.length, 1) * 8
  const length = Math.max(1, span, ...session.clips.map((c) => c.start + c.to - c.from))
  return (
    <svg className="ar-overview" viewBox={'0 0 500 ' + height} preserveAspectRatio="none" aria-hidden="true">
      {session.clips.map((c, i) => (
        <rect
          key={i}
          className="ar-take"
          data-color={c.source % 5}
          x={(500 * c.start) / length}
          y={8 * c.track + 1}
          height={6}
          rx={2}
          width={Math.max(1, (500 * (c.to - c.from)) / length - 2)}
          fill="var(--tone)"
          opacity={i === selected ? 1 : session.tracks[c.track]?.mute ? 0.2 : 0.62}
        />
      ))}
    </svg>
  )
}
