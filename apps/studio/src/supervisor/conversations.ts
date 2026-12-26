import { useEffect, useState } from 'react'

type Message = { role: 'user' | 'assistant'; text: string; search?: boolean }
type Thread = { id: string; messages: Message[] }
type Archive = { active: string; threads: Thread[] }

function empty(): Archive {
  return { active: '', threads: [] }
}

function restore(key: string): Archive {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof data?.active === 'string' && Array.isArray(data.threads) &&
        data.threads.every((t: Thread) => typeof t?.id === 'string' && Array.isArray(t.messages) &&
          t.messages.every(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string'))) return data
  } catch {
    // A blocked or damaged browser store must not prevent chatting.
  }
  return empty()
}

export function recent(messages: Message[], prompt: string) {
  const result: Message[] = []
  const bytes = (s: unknown) => new TextEncoder().encode(JSON.stringify(s)).length
  let remaining = 12500 - bytes(prompt)
  for (const message of messages.slice(-12).reverse()) {
    const entry = { role: message.role, text: message.text.slice(0, 1600) }
    remaining -= bytes(entry) + 1
    if (remaining < 0) break
    result.unshift(entry)
  }
  return result
}

export function useConversations(scope: string) {
  const key = 'stemproof.supervisor.chat.v1.' + scope
  const [archive, update] = useState(() => restore(key))
  const [unsaved, warn] = useState(false)
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(archive))
      warn(false)
    } catch {
      warn(true)
    }
  }, [archive, key])
  const messages = archive.threads.find(t => t.id === archive.active)?.messages ?? []
  function append(...entries: Message[]) {
    const id = archive.active || crypto.randomUUID()
    const thread = { id, messages: [...messages, ...entries] }
    update({ active: id, threads: [thread, ...archive.threads.filter(t => t.id !== id)] })
  }
  return {
    ...archive, messages, append, unsaved,
    select: (active: string) => update({ ...archive, active }),
    remove: (id: string) => update({
      active: archive.active === id ? '' : archive.active,
      threads: archive.threads.filter(t => t.id !== id),
    }),
  }
}
