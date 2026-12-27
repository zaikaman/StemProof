export type ViewTab = 'all' | 'favorites' | 'collections'

export const MARKETPLACE_STATE_KEY = 'sp-marketplace-state'
export const MARKETPLACE_SCROLL_KEY = 'sp-marketplace-scroll'

export const MARKETPLACE_PAGE_SIZES = [12, 24, 36] as const

export type SavedMarketplace = {
  expanded: boolean
  view: ViewTab
  sort: string
  channelFilter: number | null
  pack: string
  genreFilter: string
  bpmMinInput: string
  bpmMaxInput: string
  keyFilter: string
  assetFilter: 'ALL' | 'XLM' | 'USDC'
  priceMaxInput: string
  requiredFlags: number
  queryInput: string
  activeCollectionId: string
  page: number
  pageSize: number
}

export function readMarketplaceState(): SavedMarketplace {
  const empty: SavedMarketplace = {
    expanded: false, view: 'all', sort: 'catalog', channelFilter: null, genreFilter: '', pack: '',
    bpmMinInput: '', bpmMaxInput: '', keyFilter: '', assetFilter: 'ALL', priceMaxInput: '', requiredFlags: 0,
    queryInput: '', activeCollectionId: '', page: 1, pageSize: 12,
  }
  try {
    const raw = sessionStorage.getItem(MARKETPLACE_STATE_KEY)
    if (!raw) return empty
    const data = JSON.parse(raw) as unknown
    if (!data || typeof data !== 'object' || Array.isArray(data)) return empty
    const record = data as Record<string, unknown>
    const text = (key: string) => (typeof record[key] === 'string' ? record[key] as string : '')
    const channels = record.channelFilter
    const page = typeof record.page === 'number' && Number.isInteger(record.page) && record.page >= 1 ? record.page : 1
    const pageSize = MARKETPLACE_PAGE_SIZES.includes(record.pageSize as 12 | 24 | 36) ? Number(record.pageSize) : 12
    return {
      expanded: record.expanded === true,
      view: record.view === 'favorites' || record.view === 'collections' ? record.view : 'all',
      sort: ['catalog', 'price', 'tempo', 'title'].includes(String(record.sort)) ? String(record.sort) : 'catalog',
      channelFilter: channels === 1 || channels === 2 ? channels : null,
      genreFilter: text('genreFilter'), pack: text('pack'),
      bpmMinInput: text('bpmMinInput'),
      bpmMaxInput: text('bpmMaxInput'),
      keyFilter: text('keyFilter'),
      assetFilter: record.assetFilter === 'USDC' || record.assetFilter === 'XLM' ? record.assetFilter : 'ALL',
      priceMaxInput: text('priceMaxInput'),
      requiredFlags: typeof record.requiredFlags === 'number' && Number.isInteger(record.requiredFlags)
        ? Math.max(0, Math.min(1023, record.requiredFlags))
        : 0,
      queryInput: text('queryInput'),
      activeCollectionId: text('activeCollectionId'),
      page,
      pageSize,
    }
  } catch {
    return empty
  }
}

export function saveMarketplaceScroll() {
  try {
    sessionStorage.setItem(MARKETPLACE_SCROLL_KEY, String(window.scrollY))
  } catch {
    /* In-memory only. */
  }
}
