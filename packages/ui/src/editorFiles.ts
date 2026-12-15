type EditorFiles = { wav: File; backup?: File; brief: File; policy: File; validators: File }

// Only the files cross views. The editor runs its own full verification.
let pending: EditorFiles | undefined
export function openEditor(files: EditorFiles) {
  pending = files
  location.hash = '#editor'
  window.setTimeout(() => {
    if (pending === files) pending = undefined
  }, 30000)
}
export function takeEditorFiles() {
  const files = pending
  pending = undefined
  return files
}
