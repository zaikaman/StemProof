# Product

## Register

product

## Studio

Editors can mix mono and stereo WAV recordings, place multiple clips from one licensed source and adjust channels separately. A license follows a recording across the mix. The musician signs the recording and permissions, and the buyer signs the ordered selection at checkout. Local drafts support 32 recordings. Licensed exports use up to 16 distinct catalog recordings per Testnet purchase. The independent brief and private backup remain separate delivery items.

## Users

An editor can keep both valid payments on screen while switching the client brief. Only the matching delivery goes to the client. A standing grant sets the musician’s terms for a recording. A new campaign needs a matching purchase, and rights outside those terms require human approval. The Testnet exercises use project-controlled accounts.

- **Musicians and rightsholders** upload original recordings in WAV, FLAC, AIFF, MP3, or OGG up to 120 seconds, review local tempo, musical key, energy, peak dBFS, and loudness estimates, set an XLM price, UTC license window, and edit permissions, and sign a Standing License Grant (`Ed25519`) from their payout wallet or a one-click funded Testnet session wallet. They manage public profiles, active vs. unlisted listings, replacement terms, and settled sales history from the Musician Dashboard while full-quality lossless originals stay protected behind settlement checks.
- **Producers** browse and filter the Marketplace by channel count, genre, BPM range, musical key, maximum price, and permitted edits, audition protected previews inline, inspect musician profiles, save local favorites and collections, and send stems directly into Studio. They layer mono and stereo recordings, repeat clips, resolve restricted edits, include self-owned recordings at `0 XLM` alongside paid external stems, settle one atomic Stellar Testnet transaction, unlock verified lossless originals, manage persistent Projects with auto-saved drafts and mix version history, track UTC license windows in the Purchased Library with a separate checkout for each new campaign, and share expiring, revocable Client Review links.
- **Client reviewers** open private review links with zero accounts or wallets, compare mix versions on a synced waveform player, post timestamped feedback comments, submit approval or change-request decisions, inspect licensing status, and download authorized deliverables and offline verification files.
- **Editors and independent reviewers** receive a private production WAV (or a listening copy with its matching `.stpf` evidence backup) alongside an independently obtained `brief.json` and trust files (`policy.json` and `validators.toml`, or a `.spteam` review kit). Working completely offline in the browser verifier or native CLI, they verify audio reconstruction, signer recognition, agreement signatures, campaign scope, and Stellar settlement across all six checks, compare identical-sounding masters, cut and sign permitted shorter editions, and export JSON or private PDF reports.

## Product Purpose

StemProof connects music discovery, non-destructive mixing, atomic Stellar payouts, settlement-gated lossless delivery, private client review, and offline cryptographic WAV verification.

Two WAVs can sound identical and carry different permissions or campaign scopes. StemProof keeps public audition previews separate from protected lossless originals, lets a producer mix and pay three musicians in a single transaction, gives clients a zero-account review link, and lets any downstream editor verify what recordings went into a mix, what each contributor signed, and whether each agreed payment settled on a disconnected machine. It surfaces missing evidence and unresolved checks explicitly and never implies that a passing check establishes copyright ownership, clears undisclosed samples, or guarantees distributor acceptance.

Checkout and payouts currently run on Stellar Testnet, where test XLM has no cash value. Visitors without a browser wallet extension can activate a single-account auto-funded Testnet session wallet alongside external Stellar wallets.

## Brand Personality

Precise, musical, direct. Speak like a trusted studio engineer. Name the recording, the permission, the action, and the consequence in plain language. Let the landing page tell the story through sound, movement, and physical studio objects. In the workspace, keep the active mix, compatibility guidance, payment state, and verification verdict immediately legible.

## Anti-references

Avoid generic SaaS layouts, repeated feature cards, decorative statistics, wordy instructions, and dashboards that resemble crypto trading terminals. StemProof draws its identity from records, sleeves, tape machines, waveform timelines, and studio consoles.

## Design Principles

1. **Start with the task.** Keep the next action—auditioning a stem, resolving a permission conflict, settling checkout, or checking a verdict—beside the recording or agreement it affects.
2. **Make the artwork useful.** A record accepts a WAV drop, generative sleeves distinguish campaigns, orders, and editions at a glance, and illustrations give way to live audio and evidence once loaded.
3. **Separate sound from permission.** Show musical fit (BPM, Camelot key, energy, sample-exact PCM) alongside signed rights (edit permissions, campaign brief, UTC dates), and never present generated artwork or a signature alone as proof of rights clearance.
4. **Keep handoffs explicit.** Separate public audition previews from settlement-gated lossless originals, distinguish browser-local drafts and collections from signed deliverables, and state clearly what offline recipients need from independent sources (`brief.json`, `policy.json`, `validators.toml`, or `review-kit.spteam`, plus the private WAV or `.stpf` backup).
5. **Spend motion deliberately.** Reserve vinyl pressing choreography and the tilted record-split transition for desktop landing storytelling and crossing into the workspace. Keep repeated studio, marketplace, review, and verifier actions immediate, and switch mobile and reduced-motion views to calm, animation-free layouts.

## Accessibility & Inclusion

Target WCAG 2.2 AA. Support full keyboard navigation, visible focus outlines, accessible names, live status announcements, and readable responsive layouts down to 390px mobile widths and high zoom. Offer keyboard-accessible file pickers alongside drag-and-drop. Respect `prefers-reduced-motion` and the local reduced-motion preference (`sp-still`), provide a native-scroll mobile landing page, pair every semantic color with explicit labels (`Pass`, `Fail`, `Unknown`, `Allowed`, `Blocked`, `Needs review`, `Compatible`, `Restricted`), and keep all licensing, compatibility, review, and verification findings understandable without audio playback.
