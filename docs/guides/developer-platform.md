# Developer platform

In the local demo, open **Developers -> Version 4 test vectors**. Run the USDC treasury check, inspect the routing result and try the confidential receipt with a missing, matching or incorrect key. Each example checks one claim with the same WASM verifier used by the [SDK](../../sdk/README.md). Only a full review with the independent brief can clear a WAV for delivery.

Start with the [packed SDK examples](../../sdk/README.md#standalone-checks). Follow the [architecture decisions](../architecture-decisions.md) from wallet authorization to offline review. See [contribution checks](../../CONTRIBUTING.md) and [private security reporting](../../SECURITY.md).

An asset library imports a WAV for Northstar Winter. The payment is genuine, but the producer sent the Spring license. **How does the library catch that before an editor publishes the ad?** Run the same Rust verifier that powers StemProof inside the import process. The library can hold the file, show the campaign mismatch and keep the three confirmed payouts in its audit record.

## Try the developer portal

Start [the bundled demo](../../README.md#how-to-run) with `node demo.mjs` or `pnpm demo`. Choose **Developers** in the sidebar or open [the local portal](http://127.0.0.1:5173/#developers) on the default port.

1. In **Testnet replay**, keep **Master A** selected and choose **Northstar Winter**. Look for `CAMPAIGN_MISMATCH` under campaign rights and **Pass** under Stellar settlement. Choose **Save JSON** and inspect `context.transfers` in `license-report.json`.
2. Switch to **Master B**. The verdict changes to **Pass**. Compare the two reports. The audio digest stays the same while the transaction and edition identifiers change.
3. In **Local files**, load `stripped.wav`, `a.json`, `policy.json` and `validators.toml` from **Download test fixtures**. Expect **Unknown**. Attach `a.stpf` as the evidence backup to get **Pass**. Remove it to reproduce the missing-evidence case.

The portal checks local files on the device. For a real delivery, get the brief from the client and the policy and validator list from an independent trusted source. Keep the WAV, private evidence and reports together in restricted storage.

## Run a Node.js intake check

In a new project folder, save **Download SDK** (`verify.tgz`), `SHA256SUMS` and [`intake.mjs`](../../sdk/intake.mjs) from the portal. Download `a.wav`, `a.json`, `b.json`, `policy.json` and `validators.toml` into the same folder. Check the archive against a trusted copy of the checksum before installation.

~~~powershell
if ((Get-FileHash ./verify.tgz).Hash -ne ((Get-Content ./SHA256SUMS -Raw) -split '\s+')[0]) {
    throw 'SDK checksum mismatch'
}
npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz
node intake.mjs a.wav a.json policy.json validators.toml
node intake.mjs a.wav b.json policy.json validators.toml
~~~

The first command that runs `intake.mjs` passes. The second deliberately exits with code 1. Both write a `stemproof/review/1` report to stdout. For a listening copy, pass its matching `.stpf` as the fifth file. The [native CLI](offline-rehearsal.md) follows the same exit convention.

| Exit | Result | Suggested action for an asset library |
| ---: | --- | --- |
| 0 | `pass` | Mark the asset eligible for the checked brief. Retain the exact inputs and report. |
| 1 | `fail` | Hold the asset. Show the failed findings so the producer can correct the delivery. |
| 2 | `unknown` | Request missing evidence or resolve a pending decision. |
| 3 | Execution error | Read stderr and check file access, arguments and limits before retrying. |

## Embed verification in Node or a browser

[`@stemproof/verify`](../../sdk/README.md) ships as a downloadable ES module with TypeScript declarations and the Rust WebAssembly engine embedded. The installed SDK has no runtime dependencies and needs no wallet, API key or network connection. Supply the exact file bytes as `Uint8Array` or Node `Buffer` values.

~~~ts
import { verify, type VerificationInput } from '@stemproof/verify'

export function inspectDelivery(files: VerificationInput) {
  const report = verify(files)
  return {
    eligible: report.overall === 'pass',
    issues: report.findings.filter(finding => finding.status !== 'pass'),
    report,
  }
}
~~~

The [input type](../../sdk/index.d.ts) requires `wav`, `brief`, `policy` and `validators`, plus `backup` for detached evidence. Verification runs synchronously and throws on invalid arguments or engine errors. Use the [browser adapter](../../sdk/browser.ts) in a module worker to keep the interface responsive. See [input limits](../../sdk/README.md#api), [evidence formats](../../sdk/README.md#evidence-and-reports) and [report types](../../sdk/report.d.ts).

Use `overall` for eligibility and `findings[].reason` for diagnostics. A single check can produce several findings, one per recording. Keep `context.masterDigest`, `editionDigest`, `txHash` and `policyHash` when indexing reports. Recheck the original inputs before relying on a report supplied by someone else.

## Receive payment and review events

A connected workspace can notify one trusted HTTPS receiver for the entire deployment. The offline demo emits no events. Use notifications to schedule work and verify the actual WAV against the brief before release.

| Event | Trigger | Suggested use |
| --- | --- | --- |
| `payment.confirmed` | First registration of a confirmed Testnet order | Reconcile the order ID, transaction hash, ledger and total stroops. |
| `review.commented` | A new comment or reply | Route feedback to the correct review and version. |
| `review.decided` | Approval or change request | Refresh the version's review status before delivery. |

The [receiver example](../../sdk/receiver.mjs) authenticates the timestamp and original request bytes with HMAC-SHA256 before parsing JSON. Persist each `stemproof/event/1` event by unique `id` before returning a 2xx response. Delivery can repeat or arrive out of order. The [dispatcher](../../apps/workspace-service/src/webhooks.ts) retries failed deliveries up to eight total attempts. See [webhook setup and recovery](../../apps/workspace-service/README.md#webhooks) for configuration and exhausted deliveries.
