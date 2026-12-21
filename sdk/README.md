# @stemproof/verify

Use Node 24 or a modern browser module worker with WebAssembly enabled. Install the downloaded package with `npm install ./verify.tgz`. The package embeds the same Rust verifier as the workspace. It has no runtime dependencies, network requests or wallet requirement. Check the download against SHA256SUMS from a trusted release.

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

Supply Uint8Array or Node Buffer values for wav (up to 96 MiB), brief, policy, validators (128 KiB each) and optional backup (149 MiB). A listening copy needs its matching backup. Read exact bytes without reserializing. Verification runs synchronously. Use a worker with memory and time limits for untrusted input. Invalid arguments and engine errors throw. The examples directory contains Node intake, a browser TypeScript adapter and a signed webhook receiver.

## Evidence and reports

The stereo 48 kHz PCM16 WAV carries an optional RIFF stpf chunk. Its payload can also travel separately as a private .stpf file. STPF v1 starts with ASCII STPF and little-endian u16 version 1, followed by five little-endian u32 length-prefixed fields containing manifest JSON, three mono PCM sources in slot order and settlement proof JSON. Arrangement v2 starts with STPF and byte 2, then a length-prefixed manifest, a one-byte recording count, each channel count (one byte) and length-prefixed PCM, then length-prefixed proof. Lengths count bytes, use little-endian u32 and exclude their own prefix. Preserve the complete envelope. Source PCM may be recoverable.

The independent brief JSON binds campaignId, recipientId, useCode and UTC useAt. The policy JSON and validators TOML supply trust anchors. A detached backup can establish a matching purchase for identical PCM without identifying which sale produced the stripped file.

The returned stemproof/review/1 object contains overall (pass, fail or unknown), context and findings. Context includes nullable campaign, ledger, txHash, digests, transfers (payee and decimal stroops strings) and a backupUsed flag. A finding identifies check, target, status, machine reason, detail, expected and actual. Multiple findings can share a check. Branch on overall and status, never on human wording. See report.d.ts for the complete field contract. Treat a received JSON report as a summary and rerun verification against the original inputs.
