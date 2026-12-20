import { useEffect, useRef } from 'react'
import { IconFile, IconUpload } from '@stemproof/ui'

type Props = {
  label: string
  hint: string
  accept: string
  file: File | undefined
  onChange: (file: File | undefined) => void
}

export function WorkspaceFile({ label, hint, accept, file, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!file && input.current) input.current.value = ''
  }, [file])
  return <label className="pw-file">
    <input ref={input} type="file" aria-label={label} accept={accept} onChange={e => onChange(e.target.files?.[0])} />
    {file ? <IconFile size={22}/> : <IconUpload size={22}/>}
    <span><strong>{file?.name || label}</strong><small>{hint}</small></span>
    <span>{file ? 'Change' : 'Choose file'}</span>
  </label>
}
