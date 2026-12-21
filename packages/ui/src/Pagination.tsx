import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { IconChevronLeft, IconChevronRight } from './Icons'
import { Select } from './Select'

export type PageMeta = {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  startIndex: number
  endIndex: number
  startDisplay: number
  endDisplay: number
  hasPrev: boolean
  hasNext: boolean
}

export type PageToken = number | 'ellipsis'

export function paginate(totalItems: number, requestedPage: number, pageSize: number): PageMeta {
  const safeSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 10
  const safeTotal = Math.max(0, Math.floor(Number.isFinite(totalItems) ? totalItems : 0))
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeSize))
  const raw = Math.floor(Number.isFinite(requestedPage) ? requestedPage : 1)
  const page = Math.min(totalPages, Math.max(1, raw))
  const startIndex = safeTotal === 0 ? 0 : (page - 1) * safeSize
  const endIndex = Math.min(safeTotal, startIndex + safeSize)
  return {
    page,
    pageSize: safeSize,
    totalItems: safeTotal,
    totalPages,
    startIndex,
    endIndex,
    startDisplay: safeTotal === 0 ? 0 : startIndex + 1,
    endDisplay: endIndex,
    hasPrev: page > 1,
    hasNext: page < totalPages,
  }
}

export function paginateItems<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number,
): PageMeta & { items: T[] } {
  const meta = paginate(items.length, requestedPage, pageSize)
  return {
    ...meta,
    items: items.slice(meta.startIndex, meta.endIndex),
  }
}

export function pageWindow(current: number, totalPages: number): PageToken[] {
  if (totalPages <= 0) return [1]
  const page = Math.min(totalPages, Math.max(1, current))
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const tokens: PageToken[] = [1]
  let start = Math.max(2, page - 1)
  let end = Math.min(totalPages - 1, page + 1)
  if (page <= 3) {
    start = 2
    end = 4
  } else if (page >= totalPages - 2) {
    start = totalPages - 3
    end = totalPages - 1
  }
  if (start > 2) tokens.push('ellipsis')
  for (let n = start; n <= end; n++) tokens.push(n)
  if (end < totalPages - 1) tokens.push('ellipsis')
  tokens.push(totalPages)
  return tokens
}

export type UsePaginationOptions = {
  defaultPageSize: number
  resetKey?: string | number | boolean
  initialPage?: number
  onStateChange?: (page: number, pageSize: number) => void
}

export function usePagination<T>(items: readonly T[], options: UsePaginationOptions) {
  const { defaultPageSize, resetKey, initialPage = 1, onStateChange } = options
  const [page, setPageState] = useState(initialPage)
  const [pageSize, setPageSizeState] = useState(defaultPageSize)
  const prevResetKey = useRef(resetKey)

  useEffect(() => {
    if (prevResetKey.current !== resetKey) {
      prevResetKey.current = resetKey
      setPageState(1)
      onStateChange?.(1, pageSize)
    }
  }, [resetKey, pageSize, onStateChange])

  const result = useMemo(
    () => paginateItems(items, page, pageSize),
    [items, page, pageSize],
  )

  const setPage = useCallback(
    (next: number) => {
      const clamped = paginate(items.length, next, pageSize).page
      setPageState(clamped)
      onStateChange?.(clamped, pageSize)
    },
    [items.length, pageSize, onStateChange],
  )

  const setPageSize = useCallback(
    (nextSize: number) => {
      const safe = Number.isInteger(nextSize) && nextSize > 0 ? nextSize : defaultPageSize
      setPageSizeState(safe)
      setPageState(1)
      onStateChange?.(1, safe)
    },
    [defaultPageSize, onStateChange],
  )

  return {
    ...result,
    setPage,
    setPageSize,
  }
}

function pluralize(count: number, singular: string, plural: string) {
  return count === 1 ? singular : plural
}

export type PaginationProps = {
  page: number
  pageSize: number
  totalItems?: number
  hasMore?: boolean
  currentCount?: number
  onPageChange: (page: number) => void
  pageSizeOptions?: readonly number[]
  onPageSizeChange?: (pageSize: number) => void
  label?: string
  itemLabel?: readonly [singular: string, plural: string] | string
  compact?: boolean
  disabled?: boolean
  alwaysShow?: boolean
  className?: string
  scrollTargetRef?: React.RefObject<HTMLElement | null>
}

export function Pagination({
  page,
  pageSize,
  totalItems,
  hasMore = false,
  currentCount = 0,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  label = 'Pagination',
  itemLabel = ['item', 'items'],
  compact = false,
  disabled = false,
  alwaysShow = false,
  className = '',
  scrollTargetRef,
}: PaginationProps) {
  const selectId = useId()
  const knownTotal = typeof totalItems === 'number' && Number.isFinite(totalItems)
  const [singular, plural] = typeof itemLabel === 'string'
    ? [itemLabel.endsWith('s') ? itemLabel.slice(0, -1) : itemLabel, itemLabel]
    : itemLabel

  if (knownTotal) {
    const meta = paginate(totalItems, page, pageSize)
    const smallestOption =
      pageSizeOptions && pageSizeOptions.length > 0
        ? Math.min(...pageSizeOptions, pageSize)
        : pageSize
    const canChangeSize = Boolean(
      pageSizeOptions && pageSizeOptions.length > 1 && onPageSizeChange && meta.totalItems > smallestOption,
    )
    if (!alwaysShow && (meta.totalItems === 0 || (meta.totalPages <= 1 && !canChangeSize))) {
      return null
    }
    const tokens = pageWindow(meta.page, meta.totalPages)
    const go = (next: number) => {
      const target = paginate(meta.totalItems, next, meta.pageSize).page
      if (target === meta.page) return
      onPageChange(target)
      if (scrollTargetRef?.current) {
        const reduce =
          typeof window !== 'undefined' &&
          (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
            document.documentElement.classList.contains('still'))
        scrollTargetRef.current.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
      }
    }

    return (
      <nav
        className={`sp-pagination ${compact ? 'sp-pagination-compact' : ''} ${className}`.trim()}
        aria-label={label}
      >
        <span className="sp-pagination-info" role="status" aria-live="polite">
          {meta.totalItems === 0
            ? `0 ${plural}`
            : `${meta.startDisplay}–${meta.endDisplay} of ${meta.totalItems} ${pluralize(meta.totalItems, singular, plural)}`}
        </span>

        <div className="sp-pagination-controls">
          {canChangeSize && pageSizeOptions && onPageSizeChange && (
            <div className="sp-pagination-size">
              <label htmlFor={selectId}>Per page</label>
              <Select
                id={selectId}
                aria-label={`${label} page size`}
                disabled={disabled}
                value={meta.pageSize}
                onChange={(e) => onPageSizeChange(Number(e.target.value))}
              >
                {pageSizeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {meta.totalPages > 1 && (
            <div className="sp-pagination-pages">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm sp-pagination-step"
                disabled={disabled || !meta.hasPrev}
                aria-label="Previous page"
                onClick={() => go(meta.page - 1)}
              >
                <IconChevronLeft size={14} />
                <span className="sp-pagination-step-label">Prev</span>
              </button>

              {!compact && (
                <div className="sp-pagination-nums">
                  {tokens.map((token, idx) =>
                    token === 'ellipsis' ? (
                      <span key={`e-${idx}`} className="sp-pagination-ellipsis" aria-hidden="true">
                        …
                      </span>
                    ) : (
                      <button
                        key={token}
                        type="button"
                        className={`sp-pagination-num ${token === meta.page ? 'is-current' : ''}`}
                        aria-label={`Page ${token}`}
                        aria-current={token === meta.page ? 'page' : undefined}
                        disabled={disabled}
                        onClick={() => go(token)}
                      >
                        {token}
                      </button>
                    ),
                  )}
                </div>
              )}

              <span className="sp-pagination-ratio" aria-hidden="true">
                {meta.page} / {meta.totalPages}
              </span>

              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm sp-pagination-step"
                disabled={disabled || !meta.hasNext}
                aria-label="Next page"
                onClick={() => go(meta.page + 1)}
              >
                <span className="sp-pagination-step-label">Next</span>
                <IconChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </nav>
    )
  }

  // Unknown-total (cursor/offset lookahead) pagination mode
  const safeSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 20
  const safePage = Math.max(1, Math.floor(page))
  if (!alwaysShow && safePage === 1 && !hasMore) return null
  const start = currentCount === 0 ? 0 : (safePage - 1) * safeSize + 1
  const end = currentCount === 0 ? 0 : start + currentCount - 1

  return (
    <nav
      className={`sp-pagination ${compact ? 'sp-pagination-compact' : ''} ${className}`.trim()}
      aria-label={label}
    >
      <span className="sp-pagination-info" role="status" aria-live="polite">
        {currentCount === 0
          ? `Page ${safePage} · 0 ${plural}`
          : `${start}–${end} ${pluralize(currentCount, singular, plural)}`}
      </span>
      <div className="sp-pagination-controls">
        <div className="sp-pagination-pages">
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm sp-pagination-step"
            disabled={disabled || safePage <= 1}
            aria-label="Previous page"
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
          >
            <IconChevronLeft size={14} />
            <span className="sp-pagination-step-label">Prev</span>
          </button>
          <span className="sp-pagination-ratio is-visible" aria-hidden="true">
            Page {safePage}
          </span>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm sp-pagination-step"
            disabled={disabled || !hasMore}
            aria-label="Next page"
            onClick={() => onPageChange(safePage + 1)}
          >
            <span className="sp-pagination-step-label">Next</span>
            <IconChevronRight size={14} />
          </button>
        </div>
      </div>
    </nav>
  )
}
