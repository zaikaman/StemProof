import { test, expect } from 'vitest'
import { destination } from '../../apps/studio/src/offers/links'

test('local invitations and response instructions work away from the sender’s machine', () => {
  for (const base of [
    'file:///studio.html',
    'http://localhost:5173',
    'https://app.localhost./',
    'http://127.0.0.2:9000',
    'http://[::1]:5173',
    'http://0.0.0.0',
    'http://192.168.1.20',
    'http://10.0.0.1',
    'http://172.20.0.1',
    'https://studio.local',
  ]) {
    const site = new URL(base)
    expect(destination('reviewer', site)).toBe('StemProof → Settings → Independent reviewer')
    expect(destination('invited', site)).toBe('StemProof → Inbox → Respond to a producer → I’ve been invited')
    expect(destination('contributor', site)).toBe('StemProof → Inbox → Respond to a producer')
  }
})
test('public invitation links preserve the app path and omit query strings and guest tokens', () => {
  const site = new URL('https://studio.example.org/app/?ref=private#join/private')
  for (const hash of ['reviewer', 'invited', 'contributor'] as const)
    expect(destination(hash, site)).toBe('https://studio.example.org/app/#' + hash)
})
