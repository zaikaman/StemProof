import { createElement, type ComponentProps } from 'react'

/** Keep the native picker and keyboard behavior, with a truncatable label where supported. */
export function Select({ children, ...props }: ComponentProps<'select'>) {
  return (
    <select className="sp-select" {...props}>
      {typeof window !== 'undefined' && 'HTMLSelectedContentElement' in window && (
        <button type="button">{createElement('selectedcontent')}</button>
      )}
      {children}
    </select>
  )
}
