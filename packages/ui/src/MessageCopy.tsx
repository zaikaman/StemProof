import { useState } from 'react'

export function MessageCopy({ text, label }: { text: string; label: string }) {
  const [copied, set] = useState('')
  const [manual, show] = useState(false)
  return (
    <div className="message-copy">
      <button
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            set(text)
            show(false)
          } catch {
            show(true)
          }
        }}
      >
        {copied === text ? 'Copied' : label}
      </button>
      {manual && (
        <label className="sp-field mt-2">
          Select and copy this message
          <textarea className="sp-textarea" readOnly value={text} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </div>
  )
}
