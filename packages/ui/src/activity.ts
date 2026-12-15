// Ephemeral navigation hints. Never retain a file, account, name or agreement.
type Task = 'request' | 'verification'
type Action = { label: string; at: number }
export const activity: Partial<Record<Task, Action>> = {}
export function recordAction(task: Task, label: string) {
  activity[task] = { label, at: Date.now() }
}
