export const shortcuts = [
  { key: ' ', label: 'Space', action: 'Play or pause', scope: 'Quick mix playback deck or Multitrack Studio' },
  { key: 'ArrowLeft', label: 'Left arrow', action: 'Seek back', scope: 'Playback deck or seek slider' },
  { key: 'ArrowRight', label: 'Right arrow', action: 'Seek forward', scope: 'Playback deck or seek slider' },
  { key: 'z', label: 'Ctrl or Command + Z', action: 'Undo', scope: 'Mixer' },
  { key: 'Z', label: 'Ctrl or Command + Shift + Z', action: 'Redo', scope: 'Mixer' },
  {
    key: 'Tab',
    label: 'Tab, Enter and arrows',
    action: 'Select a clip with Enter. Left and right move it one snap step',
    scope: 'Multitrack Studio',
  },
] as const
export function mixerKey(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    e.altKey ||
    e.isComposing ||
    document.querySelector('dialog[open],[role=dialog]:not([hidden])')
  )
    return
  if (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable],[role=slider]'))
    return
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'y') return 'Redo'
    if (e.key.toLowerCase() !== 'z') return
    return shortcuts.find((s) => s.key === (e.shiftKey ? 'Z' : 'z'))?.action
  }
  if (e.target instanceof HTMLElement && e.target.closest('button,summary,a,[role=button]')) return
  return shortcuts.find((s) => s.key === e.key && s.key !== 'z' && s.key !== 'Z')?.action
}
