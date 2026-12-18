import { useId, type ReactNode } from 'react'

type Props<T extends string | number> = {
  label: string
  className?: string
  views: readonly { id: T; label: ReactNode }[]
  value: T
  onChange: (id: T) => void
  panel: string
}

export function ViewTabs<T extends string | number>({ label, className, views, value, onChange, panel }: Props<T>) {
  const prefix = useId()
  return (
    <div className={'fc-segmented ' + (className ?? '')} role="tablist" aria-label={label}>
      {views.map(({ id, label }, index) => (
        <button key={id} id={prefix + index} type="button" role="tab" aria-selected={id === value}
          tabIndex={id === value ? 0 : -1} aria-controls={panel}
          onClick={() => onChange(id)}
          onKeyDown={event => {
            const target = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
              : event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : undefined
            if (target === undefined) return
            event.preventDefault()
            const next = (target + views.length) % views.length
            onChange(views[next]!.id)
            document.getElementById(prefix + next)?.focus()
          }}>{label}</button>
      ))}
    </div>
  )
}
