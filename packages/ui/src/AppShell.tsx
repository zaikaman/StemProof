import { Help } from './Journey'
import { Tutorial, TutorialLink, useTutorial } from './Tutorial'
import type { TutorialScope } from './lessons'
import { createContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Mark, rootHref } from './site'
import { useSidebarCollapsed, useTheme } from './theme'
import { IconMenu, IconMoon, IconPanelLeft, IconSun, IconX } from './Icons'

export interface NavItem {
  id: string
  label: string
  icon: ReactNode
  active: boolean
  href?: string | undefined
  onClick?: (() => void) | undefined
  badge?: string | undefined
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

interface AppShellProps {
  homeHref?: string | undefined
  homeLabel?: string | undefined
  groups: NavGroup[]
  hideHelp?: boolean | undefined
  tutorialScope?: TutorialScope
  sidebarFooter?: ReactNode | undefined
  sidebarFooterCollapsed?: ReactNode | undefined
  headerLeft?: ReactNode | undefined
  headerRight?: ReactNode | undefined
  children: ReactNode
  className?: string | undefined
}

export const StudioTheme = createContext<ReturnType<typeof useTheme> | null>(null)

const railPrint = (
  <svg className="fc-rail-print" viewBox="0 0 256 210" aria-hidden="true" preserveAspectRatio="none">
    {Array.from({ length: 48 }, (_, i) => (
      <path key={i} d={`M-12 ${52 + i * 2} C74 ${-55 + i * 4.2} 145 ${260 - i * 4.1} 268 ${55 + i * 2.4}`} />
    ))}
  </svg>
)

export function AppShell({
  homeHref,
  homeLabel = 'StemProof home',
  groups,
  hideHelp = false,
  tutorialScope = 'site',
  sidebarFooter,
  sidebarFooterCollapsed,
  headerLeft,
  headerRight,
  children,
  className = '',
}: AppShellProps) {
  useEffect(() => {
    try {
      document.documentElement.classList.toggle('still', localStorage.getItem('sp-still') === 'true')
    } catch {
      /* Preferences are optional. */
    }
  }, [])
  const appearance = useTheme()
  const tutorial = useTutorial(tutorialScope, groups.flatMap(group => group.items).find(item => item.id === tutorialScope))
  const { theme, toggle } = appearance
  const { collapsed, setCollapsed } = useSidebarCollapsed()
  const hasSidebar = groups.length > 0
  const pending = groups.flatMap(g => g.items).find(item => item.id === 'team')?.badge
  const [drawerOpen, setDrawerOpen] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const panel = drawer.current
    if (!hasSidebar || !drawerOpen || !panel) return
    panel.showModal()
    const desktop = matchMedia('(min-width: 901px)')
    const close = () => setDrawerOpen(false)
    desktop.addEventListener('change', close)
    window.addEventListener('hashchange', close)
    return () => {
      desktop.removeEventListener('change', close)
      window.removeEventListener('hashchange', close)
      panel.close()
    }
  }, [drawerOpen])

  const brandNode = (
    <>
      <Mark />
      <span className="fc-brand-name">StemProof</span>
    </>
  )

  function renderSidebar(isDrawer: boolean) {
    const rail = !isDrawer && collapsed
    const project = new URLSearchParams(location.search).get('project')
    const footerNode = rail ? sidebarFooterCollapsed : sidebarFooter
    return (
      <div className="fc-sidebar-inner">
        <div className="fc-sidebar-brand">
          {homeHref ? (
            <a
              className="fc-brand-link"
              href={homeHref === '#home' ? rootHref('#home') : homeHref}
              aria-label={homeLabel}
              onClick={() => setDrawerOpen(false)}
            >
              {brandNode}
            </a>
          ) : (
            <div className="fc-brand-link">{brandNode}</div>
          )}
          {isDrawer ? (
            <button
              type="button"
              className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm fc-mobile-close"
              aria-label="Close navigation"
              onClick={() => setDrawerOpen(false)}
            >
              <IconX size={16} />
            </button>
          ) : !collapsed ? (
            <button
              type="button"
              className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm fc-sidebar-toggle"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              aria-expanded={true}
              onClick={() => setCollapsed(true)}
            >
              <IconPanelLeft size={15} />
            </button>
          ) : null}
        </div>

        <nav
          className="fc-sidebar-nav"
          aria-label={isDrawer ? 'Mobile primary navigation' : 'Primary navigation'}
        >
          {groups.map((group) => {
            const groupActive = group.items.some((item) => item.active)
            return (
              <div
                key={group.title}
                className={'fc-nav-group' + (groupActive ? ' has-active' : '')}
              >
                <div className="fc-nav-group-header">
                  <span className="fc-nav-group-title">{group.title}</span>
                </div>
                <div className="fc-nav-list">
                  {group.items.map((item) => {
                    const cls = 'fc-nav-item' + (item.active ? ' active' : '')
                    if (item.href) {
                      return (
                        <a
                          key={item.id}
                          href={item.href}
                          className={cls}
                          aria-label={item.label}
                          aria-description={item.id === 'team' && item.badge ? item.badge + ' pending invitations' : undefined}
                          title={rail ? item.label : undefined}
                          aria-current={item.active ? 'page' : undefined}
                          onClick={() => setDrawerOpen(false)}
                        >
                          <span className="fc-nav-icon">{item.icon}</span>
                          <span className="fc-nav-label">{item.label}</span>
                          {item.badge && <span className="fc-nav-badge">{item.badge}</span>}
                        </a>
                      )
                    }
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={cls}
                        aria-label={item.label}
                        title={rail ? item.label : undefined}
                        aria-pressed={item.active}
                        onClick={() => {
                          item.onClick?.()
                          setDrawerOpen(false)
                        }}
                      >
                        <span className="fc-nav-icon">{item.icon}</span>
                        <span className="fc-nav-label">{item.label}</span>
                        {item.badge && <span className="fc-nav-badge">{item.badge}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
          {!hideHelp && tutorialScope === 'site' && <TutorialLink tutorial={tutorial} compact={rail} closeMenu={() => setDrawerOpen(false)} />}
          {!rail && railPrint}
        </nav>

        {project && (
          <div className="fc-sidebar-project">
            <a className="fc-nav-item" href={location.pathname + '#app'} aria-label="Leave project" title={'Leave project ' + project}>
              <span className="fc-nav-icon"><IconX size={16} /></span>
              <span className="fc-nav-label">Leave project · {project.slice(0, 8)}</span>
            </a>
          </div>
        )}
        {footerNode && <div className="fc-sidebar-footer">{footerNode}</div>}
      </div>
    )
  }

  return (
    <div
      className={`fc-shell${hasSidebar && collapsed ? ' sidebar-collapsed' : ''}${!hasSidebar ? ' no-sidebar' : ''}${className ? ' ' + className : ''}`}
    >
      {hasSidebar && (
        <>
          <aside className="fc-sidebar" aria-label="Sidebar">
            {renderSidebar(false)}
          </aside>

          <dialog
            ref={drawer}
            className="fc-drawer"
            aria-label="Mobile navigation"
            onCancel={() => setDrawerOpen(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) setDrawerOpen(false)
            }}
          >
            {drawerOpen && (
              <aside className="fc-sidebar fc-sidebar-drawer" aria-label="Mobile navigation">
                {renderSidebar(true)}
              </aside>
            )}
          </dialog>
        </>
      )}

      <div className="fc-workspace">
        <header className="fc-topbar">
          <div className="fc-topbar-left">
            {hasSidebar && (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-icon fc-btn-sm fc-mobile-trigger"
                aria-label="Toggle menu"
                aria-description={pending ? pending + ' pending invitations' : undefined}
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((open) => !open)}
              >
                <IconMenu size={16} />
                {pending && <span className="fc-nav-badge">{pending}</span>}
              </button>
            )}
            {hasSidebar && collapsed && (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-icon fc-sidebar-expand"
                aria-label="Expand sidebar"
                title="Expand sidebar"
                aria-expanded={false}
                onClick={() => setCollapsed(false)}
              >
                <IconPanelLeft size={16} />
              </button>
            )}
            {headerLeft}
          </div>
          <div className="fc-topbar-right">
            {headerRight}
            {!hideHelp && <Help onTutorial={tutorial.open} />}
            {hideHelp && tutorialScope !== 'site' && <button type="button" className="fc-btn fc-btn-secondary" data-help onClick={tutorial.open}>Tutorial</button>}
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-icon"
              aria-label="Toggle color theme"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={toggle}
            >
              {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
            </button>
          </div>
        </header>

        <Tutorial tutorial={tutorial} />
        <div className="fc-scroll-area">
          <StudioTheme.Provider value={appearance}>{children}</StudioTheme.Provider>
        </div>
      </div>
    </div>
  )
}
