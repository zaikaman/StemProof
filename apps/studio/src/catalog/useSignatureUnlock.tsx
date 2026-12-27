import { useEffect, useRef, useState } from 'react'
import { ActionDialog } from '@stemproof/ui'

type Prompt = { subject: string; finish: (secret: string) => void }

export function useSignatureUnlock() {
  const [subject, setSubject] = useState('')
  const prompt = useRef<Prompt | null>(null)
  useEffect(() => () => { prompt.current?.finish('') }, [])
  function unlock(label: string) {
    return new Promise<string>((resolve, reject) => {
      if (prompt.current) return reject(Error('Finish the open signing request first.'))
      prompt.current = {
        subject: label,
        finish: value => value ? resolve(value) : reject(Error('Signing cancelled. The existing order is unchanged.')),
      }
      setSubject(label)
    })
  }
  function finish(value: string) {
    prompt.current?.finish(value)
    prompt.current = null
    setSubject('')
  }
  const dialog = subject && <ActionDialog open onOpenChange={open => { if (!open) finish('') }}
    label="Hybrid signature" title={'Sign ' + subject}
    description="Unlock your ML-DSA-44 key for this signature. Your wallet will confirm the binding.">
    <form onSubmit={e => {
      e.preventDefault()
      const input = e.currentTarget.elements.namedItem('secret') as HTMLInputElement
      finish(input.value)
      input.value = ''
    }}>
      <label className="sp-field">Key passphrase
        <input className="sp-input" name="secret" type="password" autoComplete="off" required />
      </label>
      <button className="fc-btn fc-btn-primary">Unlock and sign</button>
    </form>
  </ActionDialog>
  return { unlock, dialog }
}
