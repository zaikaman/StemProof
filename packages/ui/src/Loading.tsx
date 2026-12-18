import { type CSSProperties } from 'react'
import { Mark } from './site'
import { getStoredSidebarCollapsed } from './theme'

export function Spinner({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={className ? 'sp-spinner ' + className : 'sp-spinner'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.8" />
      <path
        d="M8 2a6 6 0 0 1 6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function LoadingNote({
  label,
  compact = false,
  className = '',
  as = 'div',
}: {
  label: string
  compact?: boolean
  className?: string
  as?: 'div' | 'p' | 'span'
}) {
  const cls =
    'sp-loading-note' + (compact ? ' is-compact' : '') + (className ? ' ' + className : '')
  if (as === 'span') {
    return (
      <span role="status" className={cls}>
        <Spinner size={compact ? 13 : 14} />
        <span>{label}</span>
      </span>
    )
  }
  if (as === 'p') {
    return (
      <p role="status" className={cls}>
        <Spinner size={compact ? 13 : 14} />
        <span>{label}</span>
      </p>
    )
  }
  return (
    <div role="status" className={cls}>
      <Spinner size={compact ? 13 : 14} />
      <span>{label}</span>
    </div>
  )
}

export function Skeleton({
  className = '',
  width,
  height,
  radius,
}: {
  className?: string
  width?: string | number | undefined
  height?: string | number | undefined
  radius?: string | number | undefined
}) {
  const style: CSSProperties = {}
  if (width !== undefined) style.width = width
  if (height !== undefined) style.height = height
  if (radius !== undefined) style.borderRadius = radius
  return (
    <span
      aria-hidden="true"
      className={className ? 'sp-skeleton ' + className : 'sp-skeleton'}
      style={style}
    />
  )
}

export function ListRowsSkeleton({
  rows = 3,
  compact = false,
  label,
  thumb = true,
  className = '',
}: {
  rows?: number
  compact?: boolean
  label?: string
  thumb?: boolean
  className?: string
}) {
  return (
    <div
      className={'sp-skel-list' + (compact ? ' is-compact' : '') + (className ? ' ' + className : '')}
      aria-busy="true"
    >
      {label && <span className="sr-only" role="status">{label}</span>}
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sp-skel-row" aria-hidden="true">
          {thumb && <Skeleton className="sp-skel-thumb" />}
          <div className="sp-skel-lines">
            <Skeleton width={i % 2 === 0 ? '44%' : '56%'} height={14} radius={6} />
            <Skeleton width={i % 2 === 0 ? '68%' : '52%'} height={11} radius={6} />
          </div>
          <Skeleton className="sp-skel-pill" width={76} height={30} radius={8} />
        </div>
      ))}
    </div>
  )
}

const WAVE_BARS = [10, 18, 26, 16, 28, 20, 14, 24, 30, 18, 12, 22, 28, 16, 20, 12, 24, 18, 14, 22, 16, 12]

export function WaveformSkeleton({
  label = 'Preparing mix…',
  dark = false,
  className = '',
}: {
  label?: string
  dark?: boolean
  className?: string
}) {
  return (
    <div
      className={
        'sp-skel-waveform' + (dark ? ' is-dark' : '') + (className ? ' ' + className : '')
      }
      aria-busy="true"
    >
      {label && <span className="sr-only" role="status">{label}</span>}
      <Skeleton className="sp-skel-play" width={36} height={36} radius={999} />
      <div className="sp-skel-bars" aria-hidden="true">
        {WAVE_BARS.map((h, i) => (
          <span key={i} className="sp-skeleton sp-skel-bar" style={{ height: h }} />
        ))}
      </div>
      <Skeleton width={64} height={12} radius={6} />
    </div>
  )
}

export type PageSkeletonVariant = 'projects' | 'team' | 'workspace' | 'mix' | 'listening' | 'panel'

export function PageSkeleton({
  variant,
  label,
  compact = false,
}: {
  variant: PageSkeletonVariant
  label: string
  compact?: boolean
}) {
  return (
    <div className={'sp-page-skeleton' + (compact ? ' is-compact' : '')} aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>

      {variant !== 'panel' && variant !== 'mix' && (
        <div className="fc-band sp-skel-head" aria-hidden="true">
          <div className="sp-skel-head-copy">
            <Skeleton width={220} height={28} radius={8} />
            <Skeleton width="min(360px, 85%)" height={14} radius={6} />
          </div>
          <div className="sp-skel-head-actions">
            <Skeleton width={92} height={34} radius={10} />
            <Skeleton width={116} height={34} radius={10} />
          </div>
        </div>
      )}

      {variant === 'projects' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          <ListRowsSkeleton rows={3} thumb />
        </div>
      )}

      {variant === 'team' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          {!compact && (
            <div className="sp-skel-strip" aria-hidden="true">
              <div className="sp-skel-strip-left">
                <Skeleton width={180} height={14} radius={6} />
                <Skeleton width={88} height={22} radius={6} />
              </div>
              <div className="sp-skel-strip-right">
                <Skeleton width={76} height={30} radius={8} />
                <Skeleton width={76} height={30} radius={8} />
              </div>
            </div>
          )}
          <div className="sp-skel-tabs" aria-hidden="true">
            <Skeleton width={84} height={30} radius={8} />
            <Skeleton width={92} height={30} radius={8} />
            <Skeleton width={78} height={30} radius={8} />
          </div>
          <ListRowsSkeleton rows={3} thumb={false} />
        </div>
      )}

      {variant === 'workspace' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          <div className="sp-skel-steps" aria-hidden="true">
            <Skeleton width={104} height={12} radius={6} />
            <Skeleton width={120} height={12} radius={6} />
            <Skeleton width={110} height={12} radius={6} />
          </div>
          <div className="sp-skel-console" aria-hidden="true">
            <div className="sp-skel-console-cols">
              <div className="sp-skel-console-col">
                <Skeleton width={140} height={16} radius={6} />
                <Skeleton width="90%" height={13} radius={6} />
                <Skeleton width="72%" height={13} radius={6} />
                <Skeleton width={132} height={36} radius={10} />
              </div>
              <div className="sp-skel-console-col">
                <Skeleton width={124} height={16} radius={6} />
                <Skeleton width="84%" height={13} radius={6} />
                <Skeleton width="66%" height={13} radius={6} />
              </div>
            </div>
          </div>
        </div>
      )}

      {variant === 'mix' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          <div className="sp-skel-deck" aria-hidden="true">
            <WaveformSkeleton label="" dark />
          </div>
          <div className="sp-skel-stems" aria-hidden="true">
            {['Drums', 'Bass', 'Keys'].map((stem, idx) => (
              <div key={stem} className="sp-skel-stem-row">
                <Skeleton width={56} height={13} radius={6} />
                <Skeleton width={idx === 1 ? '78%' : '92%'} height={22} radius={6} />
                <Skeleton width={58} height={26} radius={6} />
              </div>
            ))}
          </div>
        </div>
      )}

      {variant === 'listening' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          <div className="sp-skel-console" aria-hidden="true">
            <div className="sp-skel-study-grid">
              {[0, 1].map((slot) => (
                <div key={slot} className="sp-skel-study-slot">
                  <Skeleton width={52} height={52} radius={8} />
                  <Skeleton width={96} height={16} radius={6} />
                </div>
              ))}
            </div>
            <div className="sp-skel-deck-wrap">
              <WaveformSkeleton label="" dark />
            </div>
          </div>
        </div>
      )}

      {variant === 'panel' && (
        <div className="fc-band sp-skel-body">
          <div className="sp-skel-status">
            <Spinner size={13} />
            <span>{label}</span>
          </div>
          <ListRowsSkeleton rows={2} compact thumb={false} />
        </div>
      )}
    </div>
  )
}

export function WorkspaceShellSkeleton({
  route,
}: {
  route: 'studio' | 'verify' | 'listen' | 'brief'
}) {
  const collapsed = getStoredSidebarCollapsed()
  const variant: PageSkeletonVariant =
    route === 'listen' ? 'listening' : route === 'studio' ? 'projects' : 'workspace'

  return (
    <div className={'fc-shell sp-shell-skeleton' + (collapsed ? ' sidebar-collapsed' : '')}>
      <aside className="fc-sidebar" aria-hidden="true">
        <div className="fc-sidebar-inner">
          <div className="fc-sidebar-brand">
            <div className="fc-brand-link">
              <Mark />
              <span className="fc-brand-name">StemProof</span>
            </div>
          </div>
          <div className="fc-sidebar-nav">
            {[
              { title: 'Produce', widths: [78, 52, 62, 56] },
              { title: 'Release', widths: [56, 76] },
              { title: 'Verification', widths: [48, 46] },
            ].map((section) => (
              <div key={section.title} className="fc-nav-group">
                <div className="fc-nav-group-header">
                  <div className="fc-nav-group-title">{section.title}</div>
                </div>
                <div className="fc-nav-list">
                  {section.widths.map((w, idx) => (
                    <div key={idx} className="fc-nav-item sp-skel-nav-item">
                      <Skeleton width={16} height={16} radius={4} />
                      <span className="fc-nav-label">
                        <Skeleton width={w} height={12} radius={6} />
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>

      <div className="fc-workspace">
        <header className="fc-topbar" aria-hidden="true">
          <div className="fc-topbar-left">
            <span className="fc-btn fc-btn-secondary fc-btn-icon fc-btn-sm fc-mobile-trigger">
              <Skeleton width={14} height={14} radius={4} />
            </span>
            <Skeleton width={118} height={14} radius={6} />
          </div>
          <div className="fc-topbar-right">
            <Skeleton width={76} height={32} radius={10} />
            <Skeleton width={36} height={36} radius={10} />
          </div>
        </header>

        <div className="fc-scroll-area">
          <div
            className="fc-frame"
            role="status"
            aria-busy="true"
            aria-label="Opening StemProof"
          >
            <PageSkeleton variant={variant} label="Opening StemProof…" />
          </div>
        </div>
      </div>
    </div>
  )
}
