import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { prove } from '../prove.ts'
import { base, save } from './plan.mjs'

// Replay the public fixture with a fresh proof and the exact candidate key.
export async function exerciseGovernance(dir, pins) {
  const stage = mkdtempSync('target/private-terms/governance-')
  try {
    const proof = await prove(JSON.parse(readFileSync(base + 'tests/input.json')),
      readFileSync(base + 'compliance.wasm'), readFileSync(join(dir, 'compliance.zkey')),
      pins.subarray(0, 32).toString('hex'))
    save(join(stage, 'sample.zkpf'), proof)
    save(join(stage, 'approved.bin'), pins)
    save(join(stage, 'vk.bin'), readFileSync(join(dir, 'vk.bin')))
    execFileSync('pwsh', ['-NoProfile', '-File', base + 'ceremony/governance.ps1', stage],
      { stdio: 'inherit' })
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
  }
}
