// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppShell } from './AppShell'
import { GridTick, IconKey, IconUser } from './Icons'
import { Pagination, usePagination } from './Pagination'

afterEach(() => cleanup())

describe('icons', () => {
  it('renders key, user and grid tick icons', () => {
    const { container } = render(
      <div>
        <IconKey size={20} />
        <IconUser />
        <GridTick className="tick" />
      </div>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(3)
    expect(container.querySelector('.tick')).toBeTruthy()
  })
})

describe('AppShell', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    )
    HTMLDialogElement.prototype.showModal = vi.fn()
    HTMLDialogElement.prototype.close = vi.fn()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('opens and closes the drawer, collapses and expands the sidebar, and navigates', () => {
    const click = vi.fn()
    render(
      <AppShell
        groups={[
          {
            title: 'Main',
            items: [
              { id: 'first', label: 'First', icon: <span>1</span>, active: true, onClick: click },
              { id: 'second', label: 'Second', icon: <span>2</span>, active: false, href: '/second' },
              { id: 'team', label: 'Team', icon: <span>3</span>, active: false, badge: '2' },
            ],
          },
        ]}
        sidebarFooter={<div>Footer</div>}
      >
        <div>Content</div>
      </AppShell>,
    )
    expect(screen.getByText('Content')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Toggle menu'))
    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled()
    expect(screen.getByLabelText('Close navigation')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Close navigation'))
    expect(screen.queryByLabelText('Close navigation')).toBeNull()
    fireEvent.click(screen.getByLabelText('Toggle menu'))
    const dialog = document.querySelector('dialog')!
    fireEvent.click(dialog)
    fireEvent.click(screen.getByLabelText('Collapse sidebar'))
    expect(screen.getByLabelText('Expand sidebar')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Expand sidebar'))
    expect(screen.getByLabelText('Collapse sidebar')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'First' }))
    expect(click).toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Second'))
  })
})

function PaginationHarness({ onChange }: { onChange: (page: number, size: number) => void }) {
  const state = usePagination(Array.from({ length: 100 }, (_, i) => i), {
    defaultPageSize: 10,
    onStateChange: onChange,
  })
  return (
    <Pagination
      page={state.page}
      pageSize={state.pageSize}
      totalItems={state.totalItems}
      onPageChange={state.setPage}
      pageSizeOptions={[10, 20, 50]}
      onPageSizeChange={state.setPageSize}
      label="Items"
      itemLabel={['item', 'items']}
    />
  )
}

describe('Pagination', () => {
  it('navigates numbered, previous and next pages and changes page size', () => {
    const onChange = vi.fn()
    render(<PaginationHarness onChange={onChange} />)
    expect(screen.getByText('1–10 of 100 items')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Page 3'))
    expect(onChange).toHaveBeenLastCalledWith(3, 10)
    fireEvent.click(screen.getByLabelText('Next page'))
    expect(onChange).toHaveBeenLastCalledWith(4, 10)
    fireEvent.click(screen.getByLabelText('Previous page'))
    expect(onChange).toHaveBeenLastCalledWith(3, 10)
    fireEvent.change(screen.getByLabelText('Items page size'), { target: { value: '20' } })
    expect(onChange).toHaveBeenLastCalledWith(1, 20)
    expect(screen.getByText('1–20 of 100 items')).toBeTruthy()
  })

  it('renders cursor mode pagination with previous and next callbacks', () => {
    const change = vi.fn()
    render(
      <Pagination
        page={2}
        pageSize={10}
        currentCount={10}
        hasMore
        onPageChange={change}
        label="Cursor items"
        itemLabel="entries"
      />,
    )
    expect(screen.getByText('11–20 entries')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Previous page'))
    expect(change).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByLabelText('Next page'))
    expect(change).toHaveBeenCalledWith(3)
  })
})
