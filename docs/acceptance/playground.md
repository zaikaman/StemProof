# Playground integration record

## What was checked on December 17, 2026

Chromium loaded the shared site over a locally routed HTTPS origin. The rehearsal used PostgreSQL 17, a local object directory and the workspace signing service with an ephemeral issuer. One visitor controlled all five wallets. Real Testnet traffic was limited to Friendbot and Stellar RPC. There were no production account writes.

The deployed [checkout contract](https://lab.stellar.org/r/testnet/contract/CAOVXXJVZ5LMXMO6S2YRCVTW6FNKNLXHSQ7UVS3LLO5AY5IRHCSTPF7V) matched the enrolled WASM hash at ledger 6294553 on protocol 30, epoch `testnet-p30-20261217`. Each fresh session requested Friendbot funding for the producer, who activated four more accounts with 10 test XLM each. Those transfers are separate from the musician payouts.

## Live Testnet results

Automated Chromium timings start at Open Playground and exclude the build. Setup ends at the client confirmation form. Payment time starts at wallet approval and ends when the verified private receipt becomes available. Total time includes setup, wallet and payment steps, archive delay, signing, encrypted client delivery, client review and the offline check. The test compares three wallet balances before and after checkout through RPC. The SHA-256 covers the complete signed private WAV. An independent browser context opens the standalone verifier with networking disabled, loads the exported review kit and brief, and checks the downloaded WAV.

| Run | Setup | Approval to proof | Total to offline pass | Balance changes in test XLM | Ledger |
| --- | ---: | ---: | ---: | --- | ---: |
| Original | 15.97 s | 313.275 s | 371.916 s | 2 / 3 / 4 | 6296080 |
| Drums repriced | 16.092 s | 433.412 s | 491.686 s | 2.5 / 3 / 4 | 6296131 |
| Bass gain changes declined | 17.791 s | 307.091 s | 369.366 s | 2 / 3 / 4 | 6296149 |

Balance changes are in drums, bass and keys order. All three offline reviews passed. These fresh transactions are independent of the bundled historical replay.

- **Original** · [Funding](https://stellar.expert/explorer/testnet/tx/a7c52838e52739900c14dc6d86dd0a4df4a8817935c85c09cbc70d3cdf918f1c) · [Activation](https://stellar.expert/explorer/testnet/tx/3372900d822a3ccd3be9d1da2d478bdaab801a2a8ec78d1b69ec29ddc232fda3) · [Checkout 60120e317bc34d183cb3f64a4db5dfe3945fa29463ab69793c3715ce74b40206](https://stellar.expert/explorer/testnet/tx/60120e317bc34d183cb3f64a4db5dfe3945fa29463ab69793c3715ce74b40206)
  - Signed private WAV SHA-256 `6beab31935a0c40adaa3bcaeac317c90fe64df85d1ed35f5d9b5badbdb2273be`
- **Drums repriced** · [Funding](https://stellar.expert/explorer/testnet/tx/20c434f00f723e543e480efb5f30a27d12ab788aa769f11efeeb7ffc2292d5f2) · [Activation](https://stellar.expert/explorer/testnet/tx/f0110d8b76c66617e85b768447d92897969097c15101decd3f5c5f93a01e8494) · [Checkout d0caaface5147b0a610be41db817e633e4a0243d887f5c1dfdceee5feeed692a](https://stellar.expert/explorer/testnet/tx/d0caaface5147b0a610be41db817e633e4a0243d887f5c1dfdceee5feeed692a)
  - Signed private WAV SHA-256 `b7251ed9031864273d9a95f96480eace2c084f64b8dd9ec5e43ead5b2660efc5`
- **Bass gain changes declined** · [Funding](https://stellar.expert/explorer/testnet/tx/8335dff1f07de2b1544aacf3570d05e70634216c1d3acf4da2cbfdf80efdc858) · [Activation](https://stellar.expert/explorer/testnet/tx/30f2d740b7f30126ee75c04b38e1246b13b8ec2a62f076267147798fc3588f38) · [Checkout f3248bea816d237e230cee7557bdba08596bb94c415746447f8bbfa2c0f870c2](https://stellar.expert/explorer/testnet/tx/f3248bea816d237e230cee7557bdba08596bb94c415746447f8bbfa2c0f870c2)
  - Signed private WAV SHA-256 `6705f55ce73c88be0287af8b2f797d4dbf0cebb72a8f6bbf1950423e95cb40db`

## Recovery and failed attempts

An additional run restored the same five non-extractable wallet keys after reload, blocked a second tab, restored an edited drum price after two role switches and resumed the producer session after exit. Reset created a new team. The previous session expired and the retention worker removed its tour in the disposable database. The brief screen had no horizontal overflow at 390 pixels after confirmation. The harness exercised keyboard dismissal and restoration of the guidance after closing the brief dialog. Earlier attempts to operate guidance while that modal held focus timed out.

Two initial attempts to register a payment with a cross-origin loopback collector left no collector jobs. A local same-origin route to the real collector resolved registration. A separate attempt to withhold recut permission on an unlocked arrangement stopped at quote review with instructions to request a locked arrangement. No settlement was attempted for that refusal.

## Reproduce the checks

Run `pnpm build` first. Use a disposable loopback PostgreSQL 17 cluster with an empty database named `postgres`, a dedicated login named `play` owning schema `playground`, and no create privilege or access to tables in schema `public`. Use a 32-character random lowercase hexadecimal password for that disposable login. Do not use hosted credentials. Set `EXNODE_PATH` to the repository-pinned executable for the collector. Run these commands in PowerShell with the port and temporary password in local variables.

```powershell
$check = 'apps/workspace-service/test/playground.live.mjs'
node $check $port $password --recovery
node $check $port $password --settle
node $check $port $password --settle --change-price
node $check $port $password --settle --reject-permission
node $check $port $password --settle --replacement
```

These opt-in checks provision actual Testnet accounts. The settlement checks spend test XLM and sign example editions. The recovery check also provisions a new team on reset. Stop and discard the disposable cluster after testing. Local browser automation exercises the in-process workspace and signing routes with an ephemeral issuer. It does not check remote object retention, a production proxy or the deployed read-only signing role. IndexedDB and Web Locks are origin-local. Non-extractability prevents key export, but hostile script in that origin could still invoke signing.

## Hosted configuration

[Open Playground](https://stemproof.vercel.app/playground/) uses the shared Vercel frontend. Both regular and Playground capabilities endpoints reported the enrolled Testnet checkout after rollout. The regular and Playground health endpoints on the signing app both returned 204. One clean hosted browser reached client confirmation in 124.248 seconds, including [producer funding](https://stellar.expert/explorer/testnet/tx/83404a2ed53c7698097b84f32c3b43b3782e6c3ef41cd2fa4c96d39a9354746e) and [activation](https://stellar.expert/explorer/testnet/tx/42613768317b37e526ba507ba9648dceac50a301e649f792af5947ffa6ac8026). These are funding references only. The local timings above exclude hosted request latency.

The existing Heroku signing app hosts two issuer profiles with distinct keys, authorization tokens and read-only database connections. A compromise of that process could affect both issuers. See [deployment operations](../operations/vercel-heroku.md) for the environment and packaging requirements.

## Additional rights

Open the private delivery, confirm the independent brief and review the grants. Choose Request additional rights, describe the new use, and share with the original producer. The client can cancel a pending request. In Inbox the producer decrypts the request using the original account on the device with the signed edition. Compare the terms, decline, record existing coverage and use the editor, or explicitly start a separate purchase. The server serializes those decisions. A retry returns the same project. The original transaction and edition remain in local workflow history. The requested changes travel in the encrypted parcel.

For the new project confirm a fresh client brief and enroll the roster. Playground assigns the five temporary identities. Regular workspaces use the existing invitation and enrollment screens. The producer must review the requested changes and enter the agreed terms. Free text does not automatically change a grant. All three musicians quote and consent again. Sign the new master and share the private edition with the requester. Delivered status records the transfer. Only the verifier can establish validity. For offline exchange export the file and use Import rights request in Projects. Offline copies do not synchronize status.

## Judging and remaining work

- **Working product** — Rehearse login, activation, reload and role switching with the browser check. Check recovery after an interrupted paid collection, stale approvals and automatic 24-hour expiry on a deployed instance.
- **Innovation** — In the historical demo compare both campaigns, then check the six-second edition, a different recipient, missing evidence and a one-sample edit while disconnected. The new scenarios use copies and run the existing verifier. The fresh delivery scenarios still need a complete live rehearsal.
- **Market fit** — Inspect a verified restriction, export a request and import it against the original signed edition in Projects. The purchase link is local workflow history. It grants no permissions. The encrypted return transfer is restricted to the original delivery sender. No independent user timings or willingness-to-use results have been collected.
- **Code quality** — Run the offline suites and workspace service tests. License reminders depend on available verified evidence and an active review policy. Guidance uses Inbox routing metadata and local order records. It cannot infer that decrypted terms are acceptable from parcel metadata. Full role-specific autosave, recovery and accessibility coverage remain open. Long-running storage retention, regular-session coexistence and isolation between visitors need further deployment validation.

## Independent usability exercise

Recruitment is pending. Keep these sessions separate from the [paired folder study](../research/trial-plan.md). Obtain consent for anonymous timing and notes. Use three unfamiliar participants with fresh browser profiles, the same build, example music and Testnet funds. Do not collect personal wallet addresses or identity data.

Give each person this task without demonstrating the controls first.

> Open Playground. Arrange a licensed mix for Northstar, take each participant's decisions yourself and get the finished WAV to the client. Check the file with the network disconnected. Explain who received payment, which edits you can make and what happens if the source recipient changes.

Start timing at Open Playground. Record time to first usable action, time waiting for evidence and total time to offline Pass or abandonment. Count a hint or intervention as assisted completion. If the person stops, record the last completed step and reason. Compare their payout explanation with that session's receipt and their permission explanation with its signed grants. Ask whether they would use this for their next client handoff and why. Report all three attempts, including failures, separately from automated runs.

## Local validation

The requested typecheck, test, build and demo check on port 5307 exited successfully. The test run included Rust, 235 Vitest cases and 90 Playwright cases. The workspace configuration, migration, collaboration, delivery, enrollment, automatic signing and two journey suites ran against an isolated local PostgreSQL 17 cluster. One automatic signing run timed out loading an invitation and passed on rerun. The encrypted rights reply check covers the original client, wrong client, wrong parcel, producer download and revocation. The hosted deployment pipeline was not run.
