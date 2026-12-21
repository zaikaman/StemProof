# StemProof

Two ads can sound identical and have different licenses. StemProof lets an editor reproduce the exact mix, check the signed permissions against an independent client brief and verify three Stellar payments from a WAV on a disconnected computer.

**Stellar Testnet only.** The demo replays two genuine [December 18 purchases](docs/release/transactions.md). The recordings are original synthetic fixtures and the project controls the demo accounts. Test XLM has no cash value.

## Studio

Open **Projects** to search Studio drafts in this browser. **Library** groups purchases for the connected wallet and links to **Backups and recovery**.

Open [Studio](https://stemproof.vercel.app/#studio). Add local 48 kHz 16-bit PCM WAVs for a private draft. Use **Layer** for another mixer channel or **Repeat** for another clip. A stereo source keeps its left and right samples. Press Space to preview and use Solo or Loop clip to check a passage. Preview meters sample the playing audio. Render the draft to hear the deterministic export. Solo and looping affect monitoring only. Select a clip and open **Fades** to set linear fade-in and fade-out times. The envelope is shown on the waveform. Fades require gain permission for a licensed export. Shortening a clip limits its fades to fit. Undo restores the previous settings.

**Keep your work.** Open **Mix projects** to name the draft, save a version, duplicate it or download a private `.spmix` file. Wait for **Saved locally** before closing. Reload the same browser profile and reopen Studio to resume. **Open project file** imports a new copy. Undo and redo apply within the current session. If two tabs edit the same mix, save a copy or load the newer draft. Name each version and compare it with the draft or another version. Restoring a version brings back its arrangement and brief. Refresh decisions with the wallet to check linked reviews. A draft approval applies to that listening copy. A matching settlement requires the recording IDs, arrangement and campaign scope to agree. Before delivery, open **Delivery readiness** and confirm the brief and trust settings independently.

Deleting a project removes its local versions. **Recording storage** shows audio usage and the estimated site quota remaining when available. Remove unused audio only after saving private backups. The cleanup keeps audio referenced by any saved multitrack draft or version.

Studio caches drafts and audio in IndexedDB on this device. Connecting a wallet in the hosted Studio starts automatic account sync. Anyone with access to this profile can open them. Files opened directly from disk may have different storage across browsers or paths. Back up before moving or clearing site data. Project files are unencrypted and include local audio and catalog previews. Removing a clip does not erase stored audio. Clearing site data removes local projects, browser wallets and order history. Preserve wallet access and purchase backups first.

**Resolve edits.** Select a local clip and choose **Register as mine** only for audio you control, or **Find compatible** to replace a recording. Check that the grant covers every edit before signing. Choose the published preview to complete the switch. The replacement applies to all clips using that recording.

For a licensed export, start with **Browse recordings** and use catalog previews throughout. Choose **Review licenses** to check the campaign, payees, prices and edit permissions. **Back to mix** keeps your campaign fields. Choose **Intended use (UTC)** for a scheduled release. The default is the license start. The end is exclusive. Importing a client brief fixes its IDs and use time. The checkout charges once per distinct licensed recording. Repeating or layering requires permission.

After checkout, **Prepare master** tracks the Stellar receipt, the original recordings and the final signature. The receipt archive can take several minutes. If delivery stops, use **Resume delivery** on that order. In **Licensed export**, download the listening WAV and matching private evidence. Share the private ZIP only with authorized recipients. Send the brief separately and confirm the verification settings independently.

Choose a recovery passphrase at checkout to download an encrypted `.sporder` file, or back up later from **Library → Studio orders & recovery**. Keep the passphrase separately. Connect the paying wallet, restore the file and choose **Resume delivery**. Recovery checks payment again without submitting another transaction. It depends on catalog access to the originals and available settlement evidence. The file cannot restore a lost wallet key. A browser-only session wallet cannot move with the order.

**Share a draft.** After **Render draft**, open **Client review** to create a 72-hour listening link. This uploads the stereo mix, including local audio. Share only with permission. Use **Refresh review activity** to check feedback and revoke access. Use **Review inbox** to find earlier links without rendering again. For a review linked to this local project, a comment can take you to the corresponding timestamp in the current mix.

**Deliver a licensed edition.** After verification, open **Licensed export**. The **Private delivery ZIP** contains the **Listening WAV**, **Private evidence backup** and instructions. Only the listening WAV is for playback and authorized distribution. The backup and ZIP contain original recordings and agreements. To share the signed edition with an authorized recipient, choose a link lifetime of 1, 3 or 7 days, authorize release of the originals and private terms, then choose **Create licensed link**. Anyone with the link can download these files until expiry or revocation. Previously downloaded copies remain accessible. The client can use **Delivery → Verify this edition** to check both files together. A **Pass** here means the delivery matches the producer-supplied brief under the supplied policy and validators.

**Check the sources.** Choose **Use my own brief** to rerun the checks against a copy obtained from the client. Replacing the brief leaves the policy and validators in place. Open **View input identifiers** to check each file’s source and compare its fingerprint with a trusted copy obtained outside the delivery. Only tick the confirmation after independently checking all three inputs. This records your judgment in the current session. It cannot change a technical result, and changing any file clears it.

**Verify a folder.** In the verifier, open the independent brief, policy and validators, then expand **Check a folder of masters**. Choose a folder or multiple files. Pair each WAV with a same-name `.stpf` when necessary. Filter eligible, failed or unresolved results. Choose **Attach evidence** on a row to pair a differently named backup. **Open result** loads the master and its evidence into the full verifier. **Export combined report (JSON)** includes every result, filenames, payment details and errors. Keep the report private. Change the brief to rerun all checks. Only a full pass indicates eligibility under the supplied settings. Keep the STPF backup private because it contains the originals. Supply the brief independently and check the trust files against a trusted source.

The editor accepts 32 sources, 64 mixer channels and 512 clips within 120 seconds, 128 MiB of source PCM and a bounded render workload. One Testnet transaction supports 1–16 licenses. The Studio catalog uses the [December 19 contract](docs/release/transactions.md). The original three-part demo and its recut tools still use the earlier contract.

See the [continuity rehearsal](docs/acceptance/multitrack-continuity.md) for two-device recovery and review service operations. After `pnpm build`, run `pnpm demo:arrangement` to replay a four-license purchase offline. Inspect the four transfers to three wallets and the files in `dist/arrangement`. The replay checks CLI and WebAssembly agreement and rejects changed audio, a different campaign and damaged evidence.

### Score a commercial

1. Drop a local MP4 or WebM into Studio, or use **Add WAV files or video**. Choose a browser-decodable cut up to 120 seconds. The short [test picture](tests/e2e/picture.mp4) changes color at two seconds and includes a tone for checking original sound.
2. Scrub the filmstrip or focus **Playhead** and use the arrow keys. The monitor shows minutes, seconds and milliseconds. Type a marker name and choose **+ Scene** or **+ Beat**. Select a music clip and use **Snap clip** beside the marker, or drag its start near the marker. Click the marker time to return to the cut.
3. Use **Browse recordings** to audition catalog previews against picture. Toggle **Mute original** to isolate the music. For narration already in the video, open **Voiceover ducking**, set the speech range and apply the desired percentage of each unmuted channel's gain. The range is manual. Partial dips use additional clips with fades and can require trim, offset, gain and layering rights. A blocked edit leaves the mix unchanged.
4. **Export cue sheet** saves JSON with credits, clip placements, source ranges, channel settings and markers. Positions are 48 kHz audio frames. Save it before changing projects, replacing the video or reloading. Video and markers stay in the current session. Music edits save with the project.
5. **Review licenses** shows the payouts. After settlement, open **Licensed export** with the same ordered recordings and arrangement to save the unchanged local video and purchase-specific cue sheet beside the soundtrack. The master ends at the last music clip. It excludes the video's original audio. Video and cue sheet stay out of client links and delivery archives.

Only the licensed WAV and its matching evidence participate in offline verification. The reference video is a separate file. No rendered video, synchronization rights beyond the signed agreements, or cue sheet is certified.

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

## Supervisor in Marketplace and Studio

Try “Japanese music with flute,” “a heroic superhero trailer with brass” or “something soft with piano.” Compare the suggestions with Moon Gate, Sky Guard and First Snow in the [72-recording demo catalog](fixtures/audio/README.md#arrangement-packs). All three packs use original synthesized music. A film reference asks for a similar mood or instrumentation, with no soundtrack rights implied.

In a configured hosted workspace, open **Marketplace → Supervisor**. Try “30-second energetic ad, 110–130 BPM, up to 12 test XLM, drums at the 18-second reveal. Require trim, repeat, fade and recut.” Review **Edit constraints**, enter the intended UTC use for a dated campaign and check the catalog again. Play an option and replace a recording. **Audition in Studio** preserves the current project. **Build this mix** saves a separate draft. Catalog prices exclude network fees. An unresolved use date still needs review against the independent brief.

For a synced wallet project, choose **Edit current mix** and review the clip details before sending. Compare the current and proposed audio. Agent mode explicitly opts into applying valid edits immediately, with one Studio Undo per change. Try “Lower the voiceover bed from 3 to 7 seconds to 40 percent of its current level.” A six-second bumper proposal checks the specific cut against edit flags. Review signed offers, the campaign and the final price at checkout. Only the producer requests permissions, signs, pays or shares.

Use only nonconfidential, authorized examples with the gateway while provider retention is unverified. The reference matcher runs locally. Mix critique sends reviewed measurements, PDF analysis sends reviewed text, artwork sends a reduced image and video sends the MP4 including its soundtrack. Optional frame fallback is a separate request. Scene estimates need human review. No direct model listening is enabled.

The optional workspace service reads `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL=gpt-6-luna` on the server. Restart the service after changing them. See [Supervisor operations and limits](apps/workspace-service/README.md#supervisor) for the opt-in live checks, FFmpeg, optional CLAP assets and rollback. The offline verifier, checkout and `pnpm demo` need no AI configuration.

## Work with a new campaign

For local development, run **pnpm dev** with Docker Desktop running and the [pinned exnode binary](apps/workspace-service/README.md) installed. It starts the catalog, receipt service and frontend together. Local listings and order history reset when the disposable catalog stops. Stellar transactions still use Testnet. For deployment, follow [production packaging](docs/operations/vercel-heroku.md).

1. **Marketplace** lets you audition previews without a wallet. Filter by [musical pack](fixtures/audio/README.md#arrangement-packs), channel count, BPM, key, price or permissions. Try **Night Ferry** for three aligned house parts or **First Session** for the original checkout rehearsal. Choose **Add to Studio** and select **Add to project** or **New project**.
2. Choose **Testnet wallet** for a browser-local signing key. In **Publish**, select a recording you control. Studio preserves 48 kHz PCM16 mono or stereo WAVs and converts other supported formats to mono. Check the preview, price, end date and permissions before signing. Open **Dashboard** to manage listings and inspect sales.
3. In **Studio**, add drums, bass and keys from the catalog for a three-musician rehearsal. Select **Review licenses** and check the campaign, intended use, grants and payout wallets. A recording you own costs 0 XLM. Include at least one paid recording from another wallet. Confirm the campaign and recipient before signing.
4. After settlement, use **Orders** to resume delivery with the paying wallet. Studio checks each original against the signed recording fingerprint. Allow time for the archive proof before signing the edition. Keep the listening WAV and private evidence backup together.
5. Open **Verify** offline with the listening WAV and matching `.stpf`, an independent client brief, policy and validators. Compare the historical campaign pair separately to see the eligible file change while both payments stay valid.

### Request permission for a campaign

A musician can quote new rights for one buyer without changing the public listing. In **Review licenses**, enter the client and campaign, then open **Request permission** on a recording published by another wallet. The musician opens **Dashboard → Open private requests** to decline, accept or edit and sign a counteroffer. The buyer uses **Check replies** in the same project to review the signed terms and revised payout.

The [Stellar Testnet checkout](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) paid 2 XLM each for drums and bass plus 7 XLM for the negotiated keyboard license. This was a controlled rehearsal using synthetic recordings. See [private permission rehearsal and deployment](docs/acceptance/private-permissions.md).

## Deliver a specific commercial edition

In **Studio → Licensed export**, open **Create a commercial edition**. Select a 30, 15 or 6 second window within the master. For an instrumental, choose vocal recordings to mute. For a clean version, silence selected recordings within one interval. The voiceover bed halves channel gains. The alternate ending fades clips in the last two seconds of the master. Audition the result, especially edit boundaries. These controls do not detect lyrics or separate vocals from mixed recordings.

**Sign and verify edition** reuses the original transaction, sources and signed terms. Every recording must permit recuts. The editor also checks each required trim, offset, gain, fade, mute, repeat and pan. If blocked, change the edit or negotiate new terms and license a new mix. Studio verifies the new audio and sidecar before making them available. Each edition has a separate review link and decision history. Use **Check latest decision** on the selected export. Campaigns lists editions separately while counting the purchase once.

Keep each matching WAV and private .stpf together. Signed edit recipes and signatures stay with the purchase in this browser. A portable purchase backup alone will not restore these edits. Reopening a purchase can require wallet access and retrieval of originals.

### Rehearse the delivery matrix offline

1. Open Verify and load `fixtures/briefs/a.json`, `fixtures/trust/policy.json` and `fixtures/trust/validators.toml`. Under **Check a folder of masters**, choose `fixtures/masters/a.wav` and `fixtures/masters/recut.wav`. Both pass the Spring campaign. Neither has an edition selection yet.
2. As the rehearsal client, open **Choose editions for delivery**. Leave the master excluded. Name the recut Bumper, require six seconds, choose **Approve for delivery** and download the delivery brief.
3. Load that file as the independent brief. Both payment checks pass against one historical Stellar Testnet transaction. The original now shows No and the bumper shows Yes. Rename a file and repeat. Names never decide the result. Change the requested duration or select Pending to test Fail or Review. Export the combined JSON for the delivery record.

The client supplies the delivery brief through an independent trusted channel. It is an unsigned instruction. A producer could create a different one. Only rely on a copy confirmed by the client. `stemproof/brief/2` extends the campaign fields with 1–64 uniquely named editions. Each entry pins an `editionDigest`, an exact `frames` count at 48 kHz, a `label` and an `approval` value. The CLI and browser check the same rules. Only `approved` can pass. `changesRequested` fails. Both `pending` and `currentRequired` remain unresolved offline. A signed review receipt proves a historical event. It cannot establish whether a later decision superseded it. Check the live review separately when required.

## Manage several cuts for one client

Open **Campaigns** with the paying wallet. Choose **New campaign** and import the client's `brief.json` or enter the client, campaign and intended UTC use time. Save the XLM budget and requirements. Use **New mix** twice, once for each cut. Both Studio projects inherit the same brief. Compare the IDs under **Rights** with a second campaign bearing the same name. Campaign and recipient IDs keep the two sets of purchases separate.

**Music** totals settled external transfers for this wallet, excluding network fees. A wallet can receive several transfers. **Deliverables** separates editable mixes from purchased editions. Refresh **Reviews** before delivery. Draft comments are matched by project and label and cannot approve a purchased edition. **Ready** depends on local evidence, current license dates, intended use and a recorded decision for the delivery preview. Check the WAV independently.

Budget and requirements stay in this browser's guest or account workspace. **Activity** includes saved versions, checkouts, loaded decisions and local download requests recorded since this feature was installed. It cannot confirm client receipt. **Export evidence** saves a private JSON report with purchase data, available settlement proofs and loaded delivery decision receipts. Download each WAV and `.stpf` from its order. Keep the independently obtained brief separate.

## Return to a project

In **Studio**, open **Mix projects** to name the draft, then enter a version name and select **Save version**. Change a track or campaign, wait for **Saved locally** and reload. Save a second version to compare the brief and track settings side by side. **Restore** replaces the working draft, so save a version first to keep current edits. **Duplicate** starts an independent copy without version history or payment rights. By default, drafts and versions stay in this browser. Anyone with access to this profile can read local data.

Open **Library** with the paying wallet and choose **Resume delivery** to locate the order in Studio. Use **New campaign** for a separate draft. Review the new brief and payment before signing.

### Automatic wallet sync

Connect your wallet in the hosted Studio and sign the account challenge. Your wallet is your account. Studio opens its workspace automatically and saves both mixers, recordings, versions, briefs, purchase recovery data, favorites, collections, review read markers, theme and catalog view. There is no sync passphrase. The service manages the encryption keys and can read synced work. Use a trusted device because the browser retains a readable cache.

- **Guest work** stays local. If Studio finds existing guest work it offers to copy it once for this wallet. Choose **Keep local** on shared devices. **Copy to account** includes referenced recordings and version history. Only copy material you can upload.
- **Switching devices** requires the same external wallet. Wait for **Saved to account** before switching. The built-in Testnet wallet stays in one browser. Disconnect to return to the guest workspace.
- **Recovery** keeps optional passphrase-protected downloads separate. Keep an independent backup and wallet access. Restoring a project or listening approval cannot grant payment rights. Verify the recovered delivery before sharing it.
- **Offline editing** continues in an open editor. When the connection returns, changes sync automatically. A wallet may request another signature after session expiry. If two devices edited the same workspace, reload and choose which copy to replace. This choice affects the whole workspace. Purchases merge separately.
- **Offline verification** uses the standalone verifier, licensed WAV, independent brief, trust files and any required sidecar. It requires no account, service or network access.

## Share a client review

In hosted Studio, render the draft, then choose **Client review** to create a listening link for 72 hours. Share a verified purchase separately from **Licensed export**. Anyone with a licensed link may receive original recordings, agreements, the brief and the review kit. Send it only to authorized recipients.

Copy the link before closing the drawer. Open it in a separate browser without a wallet, pause at 0:04, post a comment and approve the mix. Names are self-reported. The latest decision controls the current status. Review activity retains earlier decisions with timestamps and version IDs. Open Decision history to save the signed JSON and reading PDF. If enabled, save the approved preview separately. Verify the receipt offline with independently trusted service keys. See the [judge walkthrough and three payouts](docs/acceptance/review-decisions.md) and [operator setup](docs/operations/full-orbit-trust.md#decision-signing-and-rotation). Hosted signing uses `REVIEW_SIGNING_SEED`. Optional report moderation uses `REPORT_OPERATORS`. Anyone with the link can reply, resolve or reopen comments. For a licensed delivery, check the named version, download the WAV, brief, kit and offline verifier, then compare the supplied brief and trust files against independent copies.

Open **Review inbox** and select **Refresh review activity** for feedback. **Revoke link** blocks future requests immediately. It cannot recall audio or files already received. The browser test uses a historical Testnet purchase and a disposable signer in an isolated database.

## Offline rehearsal

Open **dist/product/offline/verifier.html** in Chromium and disconnect. It opens directly to the offline verifier. Use the example files under **dist/product/studio/examples**. Alternatively run the native checker.

~~~powershell
./dist/stemproof.exe verify fixtures/masters/a.wav --brief fixtures/briefs/a.json --policy fixtures/trust/policy.json --validators fixtures/trust/validators.toml --json
./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust
~~~

With the matching brief the CLI exits 0. A contradictory brief or changed sample exits 1. Missing evidence can produce Unknown and exit 2. The offline Studio can review and preview cuts. Sign in connected Studio with the Testnet session or a supported external wallet.

## Trust assumptions

Studio uses Stellar Testnet checkout `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7`. The archived multitrack purchase retains its December 19 contract and trust policy. The historical campaign pair uses checkout v2.1 at `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ`. Compare the [deployment](docs/release/deployments.md) and [marketplace rehearsal](docs/acceptance/marketplace.md). The service controls access to originals. Signed fingerprints let the buyer detect substitutions. A browser session key still depends on the integrity of the site and device.

The [contract](contracts/checkout/src/lib.rs) checks signatures, minimum prices, permission subsets and validity before paying external musicians atomically. A self-owned slot has a zero price and no transfer. Campaign terms remain private commitments. The [verifier](crates/verification/src) checks structure, audio, recognition, signatures, scope and settlement. A wallet match binds a key to a payout address or paying editor. Display names, copyright ownership, undisclosed samples and legal clearance require independent checks. The Testnet quorum uses two of three SDF validators in one organization. Recheck the policy, validators and deployment after resets.

See the [v2 protocol and rollout plan](specs/standing-grants/plan.md), [testnet run](docs/acceptance/standing-grants.md), [audio provenance](fixtures/audio/README.md) and [third-party notices](THIRD_PARTY_NOTICES.md). The test runs demonstrate technical behavior. No new user study or market adoption is claimed.
