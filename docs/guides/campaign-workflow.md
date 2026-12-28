# Work with a new campaign

Use the [hosted Marketplace](https://stemproof.vercel.app/#marketplace) or [start the connected services](local-build-and-hosting.md#connected-development-and-hosting). Browsing and auditioning are wallet-free. Publishing, buying and signing an edition require a Testnet wallet. **Signing a new checkout submits a real Testnet transaction.**

## Publish a recording

A stem is an individual part of a mix, such as a drum track or a keyboard line. In **Publish**, choose audio you control. Review the preview and local estimates for tempo, key, energy and loudness. Set a price in XLM, UTC validity window and permitted edits. Sign the standing grant with the payout wallet. A standing grant lets a producer buy within those terms without waiting for the musician to sign every order.

The public catalog serves marked previews. The service gates access to the full-quality originals. In **Dashboard**, inspect listings, unlist or replace terms, follow sales to the explorer and export the payout history. [The dashboard rehearsal](../acceptance/review-decisions.md) compares catalog records with actual Testnet balance changes.

## Find compatible parts

Filter by pack, BPM, key, channel count, price and rights. Save favorites or collections and choose **Add to Studio**. The [72-recording demo catalog](../../fixtures/audio/README.md#arrangement-packs) includes **Night Ferry** for aligned house parts and **First Session** for a multitrack checkout.

[![Night Ferry in Marketplace. Cabin Lights, Slipstream and Pier Four share a tempo of 124 BPM and the key of A minor. Cabin Lights locks gain and fades.](../demo/night-ferry-marketplace.png)](https://stemproof.vercel.app/#marketplace)

*Choose **Night Ferry** under **Musical pack**. The three parts fit together musically. Only Cabin Lights restricts gain and fades.*

Try **Golden Chords** for a concrete licensing problem. Its public grant excludes recuts. A producer who owes the client a six-second bumper can choose **Find compatible** to replace the recording across its clips, or negotiate a new grant. The signed permissions determine whether an edit qualifies. A musical match alone cannot authorize it.

## Studio

Arrange mono and stereo parts on a waveform timeline. **Layer** adds a mixer channel. **Repeat** adds a clip. Set source ranges, start times, gain, pan, mutes and linear fades. Use Space, Solo and Loop to hear a passage, then **Render draft** to hear the deterministic export. Monitoring choices stay out of the render. A draft carries no proof of payment.

![Studio timeline with two Pier Four clips, one Slipstream clip and a later entrance for Cabin Lights. Review licenses shows 9.5 XLM.](../demo/night-ferry-studio.png)

*Four clips, three licenses. Repeating Pier Four adds a second kick pattern to the mix. The quote stays at 9.5 test XLM because Studio prices each recording once.*

| Studio limit | Value |
| --- | --- |
| Draft | 32 source recordings, 64 channels, 512 clips |
| Audio | Up to 120 seconds, 128 MiB of decoded source PCM and a bounded render workload |
| Licensed checkout | 1-16 distinct recordings, at least one paid external recording |
| Master | 48 kHz, stereo, signed 16-bit PCM WAV |

Studio preserves 48 kHz PCM16 mono and stereo WAVs. Other supported imports are converted to mono. Use **Register as mine** only for recordings you control. For a licensed purchase, resolve local clips to signed catalog recordings. A license follows a distinct recording across the mix. Repeating it can require extra permissions but does not add another charge.

## Score a commercial

1. Load a browser-decodable MP4 or WebM up to 120 seconds. The [test cut](../../tests/e2e/picture.mp4) changes color at two seconds and has a tone for checking the original soundtrack.
2. Scrub the filmstrip, place a **Scene** or **Beat** marker and use **Snap clip** to align a musical entrance. Toggle **Mute original** to hear the score alone.
3. Select a speech range in **Voiceover ducking** and choose how much gain to keep. The range is manual. Studio checks the edits needed for a partial dip, including cuts and fades.
4. **Export cue sheet** saves credits, clip positions, source ranges, channel settings and markers as JSON in 48 kHz frames. Save it before reloading or replacing the picture. Video and markers stay in the session.

The master ends with the last music clip and excludes the film's original audio. The verifier checks the soundtrack WAV. The picture, rendered video and cue sheet are outside that verdict.

## Request permission for a campaign

A musician can make a buyer-specific offer without changing the listing for everyone else.

1. The producer enters the client and campaign in **Review licenses**, selects **Request permission**, and proposes rights, dates and a price.
2. The musician opens **Dashboard -> Open private requests**, reviews the scope, then declines, accepts or signs a counteroffer.
3. The producer uses **Check replies** in the same project and inspects the revised terms and payout before approving checkout.

In the [two-wallet rehearsal](../acceptance/private-permissions.md), the musician published a fresh Golden Chords listing for 3.5 test XLM. The buyer offered 6 for recut rights. The musician countered at 7. The [settled order](https://stellar.expert/explorer/testnet/tx/870491270f7685dfc73fef1894cfb77b74412b6910f4d6a762897a92789f8c37) paid **2 + 2 + 7 = 11 test XLM** plus a network fee. The counteroffer replaced the public price for that recording. The conversation and agreement text stayed off chain.

To try both roles, use two browser profiles and publish your own listing. The seeded musicians have no operator waiting to reply. The private order's local files are excluded from the public clone.

## Checkout and recovery

1. **Review licenses.** Import the client brief or enter the campaign, recipient and intended UTC use. The license start is inclusive and the end is exclusive. Check every grant, payee and price. A buyer-owned recording contributes zero XLM and creates no self-transfer.
2. **Sign once for the checkout.** The wallet authorizes the ordered selection and external transfers. Studio separately tracks transaction confirmation, receipt collection, original downloads and the final edition signature.
3. **Prepare master.** Archive evidence can take several minutes. Studio checks each original against its signed fingerprint. Sign the completed edition and download the verified WAV and matching evidence.
4. **Resume delivery if interrupted.** Open **Orders** with the paying wallet and recover the existing purchase. Check its transaction before considering another checkout. In the negotiated rehearsal, receipt registration initially failed after payment. The operator fixed the service origin and [recovered the original transaction](../acceptance/private-permissions.md) without paying twice.

## Supervisor chat

Open **Supervisor** in the sidebar of a configured workspace. Try this brief.

> Find a 30-second energetic ad bed at 110-130 BPM for at most 12 test XLM. Bring in drums at the 18-second reveal. I need trims, repeats, fades and a six-second recut.

Review **Edit constraints**, confirm the intended date and compare playable options. Ask a follow-up like "Make it slower" or "License these tracks for me." **Build this mix** creates a separate draft. Review the terms before signing or confirm a purchase with an active, bounded agent budget. Chat messages alone never authorize spending. For a synced mix, try "Lower the music under the voiceover from 3 to 7 seconds to 40 percent." Compare the proposed audio. Optional Agent mode applies valid edits with one Undo per change.

Use **History** to reopen or delete conversations saved in this browser. **Search again** checks the current catalog. The AI receives your message, up to 12 recent messages, public preview details and the Studio track count. Keep private information out of chat.

The producer controls permission requests, signing, payments and sharing. Supervisor cannot grant rights or change a verification result. The reference matcher runs locally. Optional critique sends measurements, PDF analysis sends text, artwork analysis sends a reduced image and video analysis sends the MP4 **including its soundtrack**. Direct model listening is disabled. Use authorized, nonconfidential material. Scene estimates need review and provider retention remains unverified. See the [measured results and limitations](../../apps/workspace-service/README.md#supervisor).
