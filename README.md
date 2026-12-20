# StemProof

Two ads can sound identical and have different licenses. StemProof lets an editor reproduce the exact mix, check the signed permissions against an independent client brief and verify three Stellar payments from a WAV on a disconnected computer.

**Stellar Testnet only.** The demo replays two genuine [December 18 purchases](docs/release/transactions.md). The recordings are original synthetic fixtures and the project controls the demo accounts. Test XLM has no cash value.

## Multitrack Studio

Use **Quick mix** for drums, bass and keys. Open **Projects** to search drafts from either mixer in this browser. **Library** groups purchases for the connected wallet and links to **Backups and recovery**.

Open [Multitrack Studio](https://stemproof.vercel.app/#studio?mode=arrange) or choose **Multitrack Studio** in Quick mix. Add local 48 kHz 16-bit PCM WAVs for a private draft. Use **Layer** for another mixer channel or **Repeat** for another clip. A stereo source keeps its left and right samples. Press Space to preview and use Solo or Loop clip to check a passage. Preview meters sample the playing audio. Render the draft to hear the deterministic export. Solo and looping affect monitoring only. Select a clip and open **Fades** to set linear fade-in and fade-out times. The envelope is shown on the waveform. Fades require gain permission for a licensed export. Shortening a clip limits its fades to fit. Undo restores the previous settings.

**Keep your work.** Open **Mix projects** to name the draft, save a version, duplicate it or download a private `.spmix` file. Wait for **Saved locally** before closing. Reload the same browser profile and reopen Multitrack to resume. **Open project file** imports a new copy. Undo and redo apply within the current session. If two tabs edit the same mix, save a copy or load the newer draft. Name each version and compare it with the draft or another version. Restoring a version brings back its arrangement and brief. Refresh decisions with the wallet to check linked reviews. A draft approval applies to that listening copy. A matching settlement requires the recording IDs, arrangement and campaign scope to agree. Before delivery, open **Delivery readiness** and confirm the brief and trust settings independently.

Deleting a project removes its local versions. **Recording storage** shows audio usage and the estimated site quota remaining when available. Remove unused audio only after saving private backups. The cleanup keeps audio referenced by any saved multitrack draft or version.

Multitrack caches drafts and audio in IndexedDB on this device. Connecting a wallet in the hosted Studio starts automatic account sync. Anyone with access to this profile can open them. Files opened directly from disk may have different storage across browsers or paths. Back up before moving or clearing site data. Project files are unencrypted and include local audio and catalog previews. Removing a clip does not erase stored audio. Clearing site data removes local projects, browser wallets and order history. Preserve wallet access and purchase backups first.

**Resolve edits.** Select a local clip and choose **Register as mine** only for audio you control, or **Find compatible** to replace a recording. Check that the grant covers every edit before signing. Choose the published preview to complete the switch. The replacement applies to all clips using that recording.

For a licensed export, start with **Browse recordings** and use catalog previews throughout. Review the payees, prices, edit permissions and campaign before signing. Choose **Intended use (UTC)** for a scheduled release. The default is the license start. The end is exclusive. Importing a client brief fixes its IDs and use time. The checkout charges once per distinct licensed recording. Repeating or layering requires permission. The receipt archive can take several minutes. Choose a recovery passphrase at checkout to download an encrypted `.sporder` file, or back up later from **Library → Multitrack orders & recovery**. Keep the passphrase separately. Connect the paying wallet, restore the file and choose **Resume delivery**. Recovery checks payment again without submitting another transaction. It depends on catalog access to the originals and available settlement evidence. The file cannot restore a lost wallet key. A browser-only session wallet cannot move with the order.

**Share a draft.** After **Render draft**, open **Client review** to create a 72-hour listening link. This uploads the stereo mix, including local audio. Share only with permission. Use **Refresh review activity** to check feedback and revoke access. Use **Review inbox** to find earlier links without rendering again. For a review linked to this local project, a comment can take you to the corresponding timestamp in the current mix.

**Deliver a licensed edition.** After verification, open **Licensed export**. The **Private delivery ZIP** contains the **Listening WAV**, **Private evidence backup** and instructions. Only the listening WAV is for playback and authorized distribution. The backup and ZIP contain original recordings and agreements. To share the signed edition with an authorized recipient, choose a link lifetime of 1, 3 or 7 days, authorize release of the originals and private terms, then choose **Create licensed link**. Anyone with the link can download these files until expiry or revocation. Previously downloaded copies remain accessible. The client can use **Delivery → Verify this edition** to check both files together. A **Pass** here means the delivery matches the producer-supplied brief under the supplied policy and validators.

**Check the sources.** Choose **Use my own brief** to rerun the checks against a copy obtained from the client. Replacing the brief leaves the policy and validators in place. Open **View input identifiers** to check each file’s source and compare its fingerprint with a trusted copy obtained outside the delivery. Only tick the confirmation after independently checking all three inputs. This records your judgment in the current session. It cannot change a technical result, and changing any file clears it.

**Verify a folder.** In the verifier, open the independent brief, policy and validators, then expand **Check a folder of masters**. Choose a folder or multiple files. Pair each WAV with a same-name `.stpf` when necessary. Filter eligible, failed or unresolved results. Choose **Attach evidence** on a row to pair a differently named backup. **Open result** loads the master and its evidence into the full verifier. **Export combined report (JSON)** includes every result, filenames, payment details and errors. Keep the report private. Change the brief to rerun all checks. Only a full pass indicates eligibility under the supplied settings. Keep the STPF backup private because it contains the originals. Supply the brief independently and check the trust files against a trusted source.

The editor accepts 32 sources, 64 mixer channels and 512 clips within 120 seconds, 128 MiB of source PCM and a bounded render workload. One Testnet transaction supports 1–16 licenses. This separate catalog uses the [December 19 contract](docs/release/transactions.md). The original three-part demo and its recut tools still use the earlier contract.

See the [continuity rehearsal](docs/acceptance/multitrack-continuity.md) for two-device recovery and review service operations. After `pnpm build`, run `pnpm demo:arrangement` to replay a four-license purchase offline. Inspect the four transfers to three wallets and the files in `dist/arrangement`. The replay checks CLI and WebAssembly agreement and rejects changed audio, a different campaign and damaged evidence.

## How to run

On Windows x64 install PowerShell 7, MSVC build tools and Windows SDK, Rust 1.93.0 with the repository targets, Node 24, pnpm 10.22.0, Stellar CLI 30.0.1 and wasm-bindgen 0.2.130. See the [toolchain checks](docs/build/toolchain.md). From the repository root run the following in PowerShell.

~~~powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm demo
~~~

The demo needs no environment variables, wallet or database. It opens at **#listen**. Play Master A, then click Master B while the music is playing to switch at the same point. **View receipt** shows how the selected purchase split between drums, bass and keys.

Choose **Check both licenses**, then **Try another campaign**. Switch to **Campaign B** and compare the **Payments** and **Campaign & rights** rows. Both payments still pass, but the matching master changes. Try altering one sample or opening the six-second recut.

Use **pnpm demo -Check -Port 5307** for a headless smoke test. The full local gates are **pnpm typecheck**, **pnpm test** and **pnpm build**. A build also checks the contract WASM against the [deployment record](docs/release/deployments.md) and verifies the archived purchases and fixture hashes.

## Work with a new campaign

For local development, run **pnpm dev** with Docker Desktop running and the [pinned exnode binary](apps/workspace-service/README.md) installed. It starts the catalog, receipt service and frontend together. Local listings and order history reset when the disposable catalog stops. Stellar transactions still use Testnet. For deployment, follow [production packaging](docs/operations/vercel-heroku.md).

1. **Marketplace** lets you audition marked previews without connecting a wallet. Filter for bass and require Gain. Compare Warm Sub with Locked Gain after clearing the filter. Select an artist to inspect their listings and payout address.
2. Choose **Testnet wallet** to create a browser-local key funded by Friendbot. Keep this browser profile for signing and recovery. In **Publish**, choose a recording you control (up to 120 seconds and 128 MiB). Check the 48 kHz mono conversion, BPM and key estimates. Set the price, dates and permissions, then sign the standing grant. In **Dashboard**, inspect the listing, earnings and transaction history. Unlisting ends new sales through the catalog. Existing purchases retain their evidence.
3. **Studio** lets you mix three tracks. Add your published drums, choose Locked Gain for bass and raise its volume. The Compatibility Engine suggests a permitted swap to Warm Sub. Check that your edits remain. Enter the client, campaign and UTC dates. Verify the payees and agreements. The default trio costs 2 + 3 + 4 test XLM. If you own the drums, the same wallet pays only 3 + 4 test XLM plus the network fee.
4. **Delivery** shows provisional RPC balance changes. After settlement, approve the three recording requests with the paying wallet. Studio checks each original against the signed PCM fingerprint before showing **Verified Lossless Master**. The archive collector waits for the checkpoint covering the transaction and following ledger. Reopen Recent orders with the same wallet and browser to recover without paying twice. Keep local browser data until export. The public order history contains transaction references, not the private terms or sources required for re-export. After proof verification the payer signs the edition. Download the WAV, brief and review kit separately. A permitted recut uses the same purchase.
5. **Verify** runs locally. Obtain the intended brief from the client and independently confirm the deployment policy and validator file. The producer's copies alone cannot establish intent or trust. Quick mix delivery offers a **Private licensed WAV** with original recordings, agreements and evidence for the named recipient, plus an audio-only **Listening WAV** for playback and authorized distribution. The listening WAV comes from the licensed mix, independently of approved preview export. To verify it, use the matching **Private evidence backup** (.stpf).

## Return to a project

In **Studio**, select the project name below the heading. Choose **Rename project** to name the draft, then enter a version name and select **Save version**. Change a track or campaign, wait for **Saved locally** and reload. Save a second version to compare the brief and track settings side by side. **Restore** replaces the working draft, so save a version first to keep current edits. **Duplicate** starts an independent copy without version history or payment rights. By default, drafts and versions stay in this browser. Anyone with access to this profile can read local data.

Open **Library** with the paying wallet in the original browser. Check the signed UTC dates, with reminders at 30 and 7 days remaining. **Re-export WAV** reopens delivery for the existing purchase. **License again** opens a separate draft with the same three recordings and mix. Edit the campaign or dates and review the new payment before signing. A saved mix alone grants no rights.

### Automatic wallet sync

Connect your wallet in the hosted Studio and sign the account challenge. Your wallet is your account. Studio opens its workspace automatically and saves both mixers, recordings, versions, briefs, purchase recovery data, favorites, collections, review read markers, theme and catalog view. There is no sync passphrase. The service manages the encryption keys and can read synced work. Use a trusted device because the browser retains a readable cache.

- **Guest work** stays local. If Studio finds existing guest work it offers to copy it once for this wallet. Choose **Keep local** on shared devices. **Copy to account** includes referenced recordings and version history. Only copy material you can upload.
- **Switching devices** requires the same external wallet. Wait for **Saved to account** before switching. The built-in Testnet wallet stays in one browser. Disconnect to return to the guest workspace.
- **Recovery** keeps optional passphrase-protected downloads separate. Keep an independent backup and wallet access. Restoring a project or listening approval cannot grant payment rights. Verify the recovered delivery before sharing it.
- **Offline editing** continues in an open editor. When the connection returns, changes sync automatically. A wallet may request another signature after session expiry. If two devices edited the same workspace, reload and choose which copy to replace. This choice affects the whole workspace. Purchases merge separately.
- **Offline verification** uses the standalone verifier, licensed WAV, independent brief, trust files and any required sidecar. It requires no account, service or network access.

## Share a client review

In hosted Studio, connect the producer wallet and select the project name to save mix versions. Choose **Share review**, select up to six saved versions and set an expiry. **Previews only** uploads rendered auditions, version labels, notes and project details. To include a licensed delivery, choose the matching verified purchase and attach its signed WAV from **Library**. This shares the private recordings, agreements, brief and review kit with anyone holding the link. Send it only to the named recipient.

Copy the link before closing the drawer. Open it in a separate browser without a wallet, switch versions, pause at 0:04, post a comment and approve the second mix. Names are self-reported. The latest decision controls the current status. Review activity retains earlier decisions with timestamps and version IDs. Open Decision history to save the signed JSON and reading PDF. If enabled, save the approved preview separately. Verify the receipt offline with independently trusted service keys. See the [judge walkthrough and three payouts](docs/acceptance/review-decisions.md) and [operator setup](docs/operations/full-orbit-trust.md#decision-signing-and-rotation). Hosted signing uses `REVIEW_SIGNING_SEED`. Optional report moderation uses `REPORT_OPERATORS`. Anyone with the link can reply, resolve or reopen comments. For a licensed delivery, check the named version, download the WAV, brief, kit and offline verifier, then compare the supplied brief and trust files against independent copies.

The open drawer updates feedback every five seconds for the newly created link. To return later, choose **Refresh all links with wallet**. **Revoke link** blocks future requests immediately. It cannot recall audio or files already received. The browser test uses a historical Testnet purchase and a disposable signer in an isolated database.

## Offline rehearsal

Open **dist/product/offline/verifier.html** in Chromium and disconnect. It opens directly to the offline verifier. Use the example files under **dist/product/studio/examples**. Alternatively run the native checker.

~~~powershell
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json --policy fixtures/trust/policy.json --validators fixtures/trust/validators.toml --json
./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust
~~~

With the matching brief the CLI exits 0. A contradictory brief or changed sample exits 1. Missing evidence can produce Unknown and exit 2. The offline Studio can review and preview cuts. Sign in connected Studio with the Testnet session or a supported external wallet.

## Trust assumptions

Stellar Testnet checkout v2.1 is `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ`. Compare the [deployment](docs/release/deployments.md) and [marketplace rehearsal](docs/acceptance/marketplace.md). The service controls access to originals. Signed fingerprints let the buyer detect substitutions. A browser session key still depends on the integrity of the site and device.

The [contract](contracts/checkout/src/lib.rs) checks signatures, minimum prices, permission subsets and validity before paying external musicians atomically. A self-owned slot has a zero price and no transfer. Campaign terms remain private commitments. The [verifier](crates/verification/src) checks structure, audio, recognition, signatures, scope and settlement. A wallet match binds a key to a payout address or paying editor. Display names, copyright ownership, undisclosed samples and legal clearance require independent checks. The Testnet quorum uses two of three SDF validators in one organization. Recheck the policy, validators and deployment after resets.

See the [v2 protocol and rollout plan](specs/standing-grants/plan.md), [testnet run](docs/acceptance/standing-grants.md), [audio provenance](fixtures/audio/README.md) and [third-party notices](THIRD_PARTY_NOTICES.md). The test runs demonstrate technical behavior. No new user study or market adoption is claimed.
