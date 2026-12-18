import { createStore } from 'zustand/vanilla'
import type { Arrangement, Source, Track } from '../orders/project'
import { command, type License } from './commands'
import { history, same } from './history'

export type Render = {
  revision: number
  pcm: Uint8Array<ArrayBuffer>
  signals: string[]
  hash: string
  clipped: number
  peakDb: number
}
interface Timeline {
  recipe: Arrangement
  revision: number
  dirty: boolean
  error: string
  render: Render | undefined
  canUndo: boolean
  canRedo: boolean
  begin(): void
  end(): void
  edit(slot: number, patch: Partial<Track> | 'reset' | number): void
  undo(): void
  redo(): void
  open(value: Arrangement): void
  restore(): void
  savePoint(value: Arrangement): void
  accept(result: Render): boolean
}
export function createTimeline(sources: Source[], initial: Arrangement, license?: License) {
  let saved = initial
  const log = history()
  return createStore<Timeline>((set, get) => {
    function apply(recipe: Arrangement, record = true) {
      const state = get()
      if (same(state.recipe, recipe)) return set({ error: '' })
      if (record) log.record(state.recipe)
      // Pending signatures, previews and downloads are valid only for this revision.
      set({
        recipe,
        revision: state.revision + 1,
        render: undefined,
        dirty: !same(saved, recipe),
        error: '',
        ...log.status(),
      })
    }
    function step(forward: boolean) {
      get().end()
      const next = log.step(get().recipe, forward)
      if (next) apply(next, false)
    }
    return {
      recipe: initial,
      revision: 0,
      dirty: false,
      error: '',
      render: undefined,
      ...log.status(),
      begin() {
        log.begin(get().recipe)
      },
      end() {
        log.end(get().recipe)
        set(log.status())
      },
      edit(slot, patch) {
        try {
          apply(command(get().recipe, sources, license, slot, patch))
        } catch (e) {
          set({ error: e instanceof Error ? e.message : 'Check the track settings.' })
        }
      },
      undo() {
        step(false)
      },
      redo() {
        step(true)
      },
      restore() {
        apply(saved)
      },
      open(value) {
        apply(value)
      },
      savePoint(value) {
        saved = value
        set({ dirty: !same(get().recipe, value) })
      },
      accept(result) {
        if (result.revision !== get().revision) return false
        set({ render: result })
        return true
      },
    }
  })
}
export type TimelineStore = ReturnType<typeof createTimeline>
