import { afterAll, vi } from 'vitest'
import { Socket } from 'node:net'

let attempted = false
function deny(): never {
  attempted = true
  throw new Error('Deterministic tests cannot access the network')
}
const connect = vi.spyOn(Socket.prototype, 'connect').mockImplementation(deny)
vi.stubGlobal('fetch', deny)
vi.stubGlobal('WebSocket', class { constructor() { deny() } })
afterAll(() => {
  connect.mockRestore()
  vi.unstubAllGlobals()
  if (attempted) deny()
})
