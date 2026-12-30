# @stemproof/verify

Use Node 22+ or a modern browser module worker with WebAssembly enabled. Install the downloaded package with `npm install ./verify.tgz`. The package embeds the same Rust verifier as the workspace. It has no runtime dependencies, network requests or wallet requirement. Check the download against SHA256SUMS from a trusted release.

## Verify a private payment

Pass independently approved policy JSON and validator TOML as byte arrays. An opening reveals the amount to the reviewer. Keep it out of logs and redacted exports.

```js
import { verifyCompliance, verifyConfidential } from '@stemproof/verify'

const trust = { policy, validators }
const sealed = verifyConfidential(receipt, undefined, trust)
const opened = verifyConfidential(receipt, opening, trust)
const compliance = verifyCompliance(redacted, briefCommitment, trust)
```

Use the policy for each receipt’s deployment. The WASM exports `reviewConfidential(receipt, opening, policy, validators)` and `reviewCompliance(redacted, briefCommitment, policy, validators)` return JSON strings. The independent commitment is 64 hex digits in either case. The policy selects the network, protocol, ledger interval, checkout, confidential token, proof format and the PLONK verification key for mode 2. Missing or mismatched trust inputs cannot produce a verified payment. Only an authenticated receipt without an opening returns `VIEW_KEY_MISSING`.

## Version 4 test vectors

Run `node intake.mjs --vector treasury` or call `inspectVector('treasury')` in the browser example. The Developers page runs the same checks in a worker. Each result contains only `overall` and `reasons`. The exit codes match intake. A passing example says nothing about a submitted WAV.

| Vector | Evidence and expected result |
| --- | --- |
| `grant` | Local test grant, disposable signing keys discarded. Verify Ed25519, the wallet binding and ML-DSA-44 for `PQ_MATCH`. No payment or rights issued. |
| `treasury` | USDC and full W-address routing, `ASSET_MATCH` and `MUXED_PAYEE_MATCH`. |
| `delegate` | `DELEGATION_VALID` for the captured x402 invocation and delegate. This does not check current revocation. |
| `sealed`, `opened`, `wrong-key` | Same encrypted Testnet sample, respectively `VIEW_KEY_MISSING` (unknown), `CONFIDENTIAL_MATCH` and `CONFIDENTIAL_MISMATCH`. Only the published Testnet sample opening is embedded. Keep real keys private. |
| `compliance`, `wrong-brief` | Same redacted proof, `ZK_PROOF_MATCH` or `ZK_INPUT_MISMATCH` under different brief commitments. The Spring PLONK receipt uses the public power-14 universal setup. The matching commitment is supplied separately. |

The delegated order is reconstructed from the public envelope in `fixtures/receipts/x402-testnet.json`. Its sample policy pins the historical deployment through that ledger. Obtain independent policies, validators and campaign briefs for real intake. A standing grant covers only its signed recording, terms, edit flags and time window. It does not establish ownership or clear samples.

## Asset intake

Download intake.mjs and the example files from Developers. From the fixture root in a new project run

```sh
node intake.mjs a.wav a.json policy.json validators.toml
node intake.mjs a.wav b.json policy.json validators.toml
node intake.mjs stripped.wav a.json policy.json validators.toml a.stpf
```

The first and last checks pass. The second fails campaign scope while settlement still passes. These historical Stellar Testnet examples use test XLM. Replace the example brief with the client's independent brief and both trust files with your organization's approved copies. Never derive those inputs from a delivery. Keep WAVs, backups and reports private.

For automation, capture stdout as JSON and release an asset only on exit 0. Route contradictions (1), incomplete evidence (2) and execution errors (3) to separate queues. Retain the exact input bytes alongside the report so another reviewer can reproduce the decision. A pass cannot establish ownership or clear undisclosed samples.

## API

```ts
import { verify, type VerificationInput, type Report } from '@stemproof/verify'

export function accepts(files: VerificationInput): boolean {
  const report: Report = verify(files)
  return report.overall === 'pass'
}
```

Supply Uint8Array or Node Buffer values for wav (up to 96 MiB), brief, policy, validators (128 KiB each) and optional backup (60 MiB for v1, 155,320,495 bytes for arrangements). Use the exported `limits` and `withinLimit(kind, byteLength)` to check sizes before reading. A listening copy needs its matching backup. Read exact bytes without reserializing. Verification runs synchronously. Use a worker with memory and time limits for untrusted input. Invalid arguments and engine errors throw.

## Standalone checks

From a built repository run `node scripts/check-sdk.mjs`. It installs the tarball offline outside the workspace, runs the packaged examples and compares complete reports with the native CLI. To try intake separately in PowerShell, run the following from the repository root after `pnpm build`.

```powershell
$repo = $PWD.Path
$consumer = New-Item -ItemType Directory (Join-Path $env:TEMP ([guid]::NewGuid()))
Push-Location $consumer
try {
  npm init -y
  npm install --offline --ignore-scripts --no-audit --no-fund "$repo/dist/integrations/verify.tgz"
  $examples = './node_modules/@stemproof/verify/examples'
  $f = "$repo/fixtures"
  node "$examples/intake.mjs" "$f/masters/a.wav" "$f/briefs/a.json" "$f/trust/policy.json" "$f/trust/validators.toml"
} finally { Pop-Location }
```

Intake exits 0 for pass, 1 for fail, 2 for unknown and 3 for an input or runtime error. Swap only the brief to B to see a campaign failure with valid settlement. Use stripped.wav with A for unknown, then append the path to a.stpf for recovery. Authorize delivery only on pass.

Bundle `browser.ts` into a worker. Call `inspect(wav, brief, policy, validators, backup)` with local File objects. Omit the optional fifth argument for a self-contained master. The check runs this adapter with Chromium offline and rejects any network request.

For a local webhook inbox, import `receive` from `receiver.mjs`. Pass a Node SQLite DatabaseSync connection, original request bytes, Fetch Headers and the sender's secret from secure configuration. A true result records one new event. A false result acknowledges an existing ID. Reject authentication errors and return a retryable error on database failure. Keep the inbox durable across restarts and make subsequent work idempotent by event ID. The check uses ephemeral keys and an in-memory database. The disposable workspace suite exercises the actual outbox.

## Evidence and reports

The stereo 48 kHz PCM16 WAV carries an optional RIFF stpf chunk. Its payload can also travel separately as a private .stpf file. STPF v1 starts with ASCII STPF and little-endian u16 version 1, followed by five little-endian u32 length-prefixed fields containing manifest JSON, three mono PCM sources in slot order and settlement proof JSON. Arrangement v2 starts with STPF and byte 2, then a length-prefixed manifest, a one-byte recording count, each channel count (one byte) and length-prefixed PCM, then length-prefixed proof. Lengths count bytes, use little-endian u32 and exclude their own prefix. Preserve the complete envelope. Source PCM may be recoverable.

The independent brief JSON binds campaignId, recipientId, useCode and UTC useAt. The policy JSON and validators TOML supply trust anchors. A detached backup can establish a matching purchase for identical PCM without identifying which sale produced the stripped file.

The returned stemproof/review/1 object contains overall (pass, fail or unknown), context and findings. Context includes nullable campaign, ledger, txHash, digests, transfers (payee and decimal stroops strings) and a backupUsed flag. A finding identifies check, target, status, machine reason, detail, expected and actual. Multiple findings can share a check. Branch on overall and status, never on human wording. See report.d.ts for the complete field contract. Treat a received JSON report as a summary and rerun verification against the original inputs.
