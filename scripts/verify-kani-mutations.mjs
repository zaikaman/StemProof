// Runs all 8 Kani harnesses against the unmutated source (must PASS),
// then applies one targeted negative mutation per harness in a scratch copy
// and verifies each corresponding harness FAILS (mutation KILLED).
// Never modifies the repository working tree.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_IMAGE = 'stemproof-kani:0.69.0'

export const HARNESSES = [
  {
    pkg: 'stemproof-package',
    harness: 'payout_sum_conservation',
    file: 'crates/package/src/grant.rs',
    find: 'let next_total = total.checked_add(price).ok_or("PRICE_OVERFLOW")?;',
    replace: 'let next_total = total.checked_add(price.saturating_add(1)).ok_or("PRICE_OVERFLOW")?;',
    reason: 'adds 1 stroop to payout accumulator',
  },
  {
    pkg: 'stemproof-package',
    harness: 'self_owned_paid_count_equivalence',
    file: 'crates/package/src/grant.rs',
    find: 'if (self_owned && price != 0)',
    replace: 'if (self_owned && price > 1)',
    reason: 'allows price=1 on a self-owned slot',
  },
  {
    pkg: 'stemproof-package',
    harness: 'fee_and_bounds_overflow_safety',
    file: 'crates/package/src/grant.rs',
    find: 'let next_total = total.checked_add(price).ok_or("PRICE_OVERFLOW")?;',
    replace: 'let next_total = total.wrapping_add(price);',
    reason: 'replaces checked u64 addition with wrapping_add',
  },
  {
    pkg: 'stemproof-package',
    harness: 'private_offer_and_flag_boundaries',
    file: 'crates/package/src/grant.rs',
    find: '|| granted_flags & !allowed_flags != 0',
    replace: '|| false',
    reason: 'disables permission bitmask containment check',
  },
  {
    pkg: 'stemproof-verification',
    harness: 'exact_asset_and_mux_routing',
    file: 'crates/verification/src/transfers.rs',
    find: 'if payee_mux != declared_mux_id || (payee_mux.is_some() && !body_matches)',
    replace: 'if false',
    reason: 'disables muxed payee ID and event body check',
  },
  {
    pkg: 'stemproof-verification',
    harness: 'campaign_scope_rejection',
    file: 'crates/verification/src/scope.rs',
    find: 'if brief_campaign != grant_campaign {',
    replace: 'if false {',
    reason: 'disables campaign ID mismatch check',
  },
  {
    pkg: 'stemproof-verification',
    harness: 'smart_account_budget_overflow_and_cap',
    file: 'crates/verification/src/delegation.rs',
    find: 'if order_amount > max_per_order || next > cap {',
    replace: 'if order_amount > max_per_order {',
    reason: 'disables cumulative smart-account cap enforcement',
  },
  {
    pkg: 'stemproof-checkout',
    harness: 'order_id_replay_rejection',
    file: 'contracts/checkout/src/settle.rs',
    find: 'if same_digest {\n        Error::AlreadySettled\n    } else {\n        Error::OrderConflict\n    }',
    replace: 'if same_digest {\n        Error::OrderConflict\n    } else {\n        Error::AlreadySettled\n    }',
    reason: 'swaps AlreadySettled and OrderConflict replay outcomes',
  },
]

function hasNativeKani() {
  const res = spawnSync('cargo', ['kani', '--version'], { encoding: 'utf8', windowsHide: true })
  return res.status === 0
}

function runDockerBatch(image, harnesses) {
  const payload = Buffer.from(JSON.stringify(harnesses)).toString('base64')
  const stage = mkdtempSync(join(tmpdir(), 'stemproof-kani-stage-'))
  const tarPath = join(stage, 'ws.tar')
  try {
    const tarRes = spawnSync(
      'tar',
      [
        '-cf',
        tarPath,
        '--exclude=contracts/*/test_snapshots',
        '--exclude=target',
        'Cargo.toml',
        'Cargo.lock',
        'contracts',
        'crates',
        'third-party',
        'circuits/private-terms/plonk/verifier.rs',
        'circuits/private-terms/plonk/vk.bin',
      ],
      { cwd: ROOT, encoding: 'utf8', windowsHide: true },
    )
    if (tarRes.status !== 0) {
      console.error(tarRes.stderr || 'tar failed')
      process.exitCode = 1
      return
    }
    const scriptPath = join(stage, 'run.sh')
    const runner = `#!/usr/bin/env bash
set -euo pipefail
export PATH="/usr/local/rustup/toolchains/beta-2026-12-22-x86_64-unknown-linux-gnu/bin:/usr/local/cargo/bin:/opt/kani/bin:$PATH"
export CARGO="/usr/local/rustup/toolchains/beta-2026-12-22-x86_64-unknown-linux-gnu/bin/cargo"
export RUSTUP_TOOLCHAIN="beta-2026-12-22-x86_64-unknown-linux-gnu"
ln -sfn /usr/local/rustup/toolchains/beta-2026-12-22-x86_64-unknown-linux-gnu /opt/kani/toolchain
mkdir -p /tmp/ws
tar -xf /work/ws.tar -C /tmp/ws
cd /tmp/ws
python3 - <<'PY'
import base64, json, subprocess, sys, pathlib
harnesses = json.loads(base64.b64decode("${payload}").decode())
failures = 0

def run_kani(pkg, harness):
    cmd = ["cargo", "kani", "-p", pkg, "--harness", harness]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return res.returncode, res.stdout

print("=== Baseline (must all PASS) ===")
for h in harnesses:
    rc, out = run_kani(h["pkg"], h["harness"])
    status = "PASS" if rc == 0 else "FAIL"
    print(f"{status} baseline {h['pkg']}::{h['harness']} (exit={rc})", flush=True)
    if rc != 0:
        print(out[-2500:], flush=True)
        failures += 1

print("=== Negative mutations (must all FAIL / be KILLED) ===")
for h in harnesses:
    p = pathlib.Path(h["file"])
    orig = p.read_text(encoding="utf-8")
    norm = orig.replace("\\r\\n", "\\n")
    if norm.count(h["find"]) != 1:
        print(f"FAIL mutant-setup {h['harness']}: expected 1 match in {h['file']}, got {norm.count(h['find'])}", flush=True)
        failures += 1
        continue
    mutated = norm.replace(h["find"], h["replace"], 1)
    p.write_text(mutated, encoding="utf-8")
    try:
        rc, out = run_kani(h["pkg"], h["harness"])
    finally:
        p.write_text(orig, encoding="utf-8")
    killed = rc != 0 and ("VERIFICATION:- FAILED" in out or "Failed Checks" in out or "assertion failed" in out)
    if killed:
        print(f"KILLED {h['pkg']}::{h['harness']} (exit={rc}) - {h['reason']}", flush=True)
    else:
        print(f"SURVIVED {h['pkg']}::{h['harness']} (exit={rc}) - {h['reason']}", flush=True)
        print(out[-2000:], flush=True)
        failures += 1

if failures:
    print(f"FAILED: {failures} issue(s)", flush=True)
    sys.exit(1)
print(f"PASSED: {len(harnesses)}/{len(harnesses)} baseline verified, {len(harnesses)}/{len(harnesses)} negative mutations killed", flush=True)
PY
`
    writeFileSync(scriptPath, runner)
    const res = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '--entrypoint',
        'bash',
        '-v',
        `${stage}:/work:ro`,
        '-v',
        'stemproof-kani-reg:/usr/local/cargo/registry',
        '-v',
        'stemproof-kani-git:/usr/local/cargo/git',
        image,
        '/work/run.sh',
      ],
      { stdio: 'inherit', windowsHide: true },
    )
    process.exitCode = res.status ?? 1
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

function runNativeBatch(harnesses) {
  const dir = mkdtempSync(join(tmpdir(), 'stemproof-kani-mut-'))
  try {
    for (const rel of ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'contracts', 'crates', 'third-party', 'circuits', 'fixtures']) {
      cpSync(join(ROOT, rel), join(dir, rel), { recursive: true })
    }
    const runKani = (pkg, harness) =>
      spawnSync('cargo', ['kani', '-p', pkg, '--harness', harness], {
        cwd: dir,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 32 << 20,
      })

    let failures = 0
    console.log('=== Baseline (must all PASS) ===')
    for (const h of harnesses) {
      const res = runKani(h.pkg, h.harness)
      console.log(`${res.status === 0 ? 'PASS' : 'FAIL'} baseline ${h.pkg}::${h.harness} (exit=${res.status})`)
      if (res.status !== 0) {
        console.error((res.stdout + res.stderr).slice(-2000))
        failures += 1
      }
    }
    console.log('=== Negative mutations (must all FAIL / be KILLED) ===')
    for (const h of harnesses) {
      const p = join(dir, h.file)
      const orig = readFileSync(p, 'utf8')
      const norm = orig.replaceAll('\r\n', '\n')
      const count = norm.split(h.find).length - 1
      if (count !== 1) {
        console.error(`FAIL mutant-setup ${h.harness}: expected 1 match in ${h.file}, got ${count}`)
        failures += 1
        continue
      }
      writeFileSync(p, norm.replace(h.find, h.replace))
      let res
      try {
        res = runKani(h.pkg, h.harness)
      } finally {
        writeFileSync(p, orig)
      }
      const out = (res.stdout ?? '') + (res.stderr ?? '')
      const killed = res.status !== 0 && /VERIFICATION:- FAILED|Failed Checks|assertion failed/.test(out)
      if (killed) {
        console.log(`KILLED ${h.pkg}::${h.harness} (exit=${res.status}) - ${h.reason}`)
      } else {
        console.error(`SURVIVED ${h.pkg}::${h.harness} (exit=${res.status}) - ${h.reason}`)
        console.error(out.slice(-1500))
        failures += 1
      }
    }
    if (failures > 0) {
      console.error(`FAILED: ${failures} issue(s)`)
      process.exitCode = 1
    } else {
      console.log(`PASSED: ${harnesses.length}/${harnesses.length} baseline verified, ${harnesses.length}/${harnesses.length} negative mutations killed`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const forceDocker = process.argv.includes('--docker')
const imageArgIdx = process.argv.indexOf('--image')
const image = imageArgIdx !== -1 ? process.argv[imageArgIdx + 1] : DEFAULT_IMAGE
const pkgArgIdx = process.argv.indexOf('--package')
const pkgFilter = pkgArgIdx !== -1 ? process.argv[pkgArgIdx + 1] : null

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const selected = pkgFilter ? HARNESSES.filter(h => h.pkg === pkgFilter) : HARNESSES
  if (!selected.length) {
    console.error(`Unknown --package filter: ${pkgFilter}`)
    process.exit(1)
  }
  if (!forceDocker && hasNativeKani()) {
    runNativeBatch(selected)
  } else {
    runDockerBatch(image, selected)
  }
}
