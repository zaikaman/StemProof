---
name: StemProof
description: Music licensing marketplace, studio, client review, and offline WAV verification in The Listening Room.
colors:
  primary: "#059669"
  primary-solid: "#047857"
  primary-solid-hover: "#066749"
  primary-bright: "#10b981"
  primary-hover: "#047857"
  primary-dark: "#34d399"
  primary-dark-hover: "#2dd4bf"
  primary-dark-ink: "#022c22"
  playback: "#34d399"
  vinyl-black: "#101817"
  paper: "#efefeb"
  landing-signal: "#046646"
  landing-dark: "#0e0e0e"
  base: "#f9f9f9"
  subtle: "#fbfbfb"
  surface: "#ffffff"
  surface-raised: "#ffffff"
  ink: "#262626"
  rule: "#ededed"
  rule-muted: "#e8e8e8"
  rule-loud: "#e6e6e6"
  base-dark: "#0a0a0a"
  subtle-dark: "#141414"
  surface-dark: "#171717"
  surface-raised-dark: "#1f1f1f"
  ink-dark: "#f5f5f5"
  rule-dark: "#2a2a2a"
  rule-muted-dark: "#333333"
  rule-loud-dark: "#404040"
  pass: "#047857"
  fail: "#bc2020"
  unknown: "#984506"
  info: "#1d4ed8"
  pass-dark: "#5cd47f"
  fail-dark: "#f05545"
  unknown-dark: "#f0c550"
  info-dark: "#5a8ffc"
typography:
  display:
    fontFamily: "Tight, Arial, sans-serif"
    fontSize: "18vw"
    fontWeight: 640
    lineHeight: 1
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  section-heading:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "16px"
    lineHeight: 1.5
    letterSpacing: "-0.01em"
  label:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
    lineHeight: 1
  compact:
    fontFamily: "Tight, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  fingerprint:
    fontFamily: "PlexMono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.35
  numeric:
    fontFamily: "PlexMono, ui-monospace, monospace"
    fontSize: "0.8rem"
    lineHeight: 1.45
rounded:
  xs: "4px"
  badge: "6px"
  field: "8px"
  control: "10px"
  panel: "12px"
  card: "16px"
  drawer: "18px"
  console: "20px"
  pill: "999px"
  landing: "40px"
spacing:
  tight: "6px"
  small: "8px"
  group: "12px"
  card: "20px"
  band: "24px"
  gutter: "28px"
components:
  button-primary:
    backgroundColor: "{colors.primary-solid}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-solid-hover}"
  button-primary-dark-theme:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.primary-dark-ink}"
  button-primary-dark-theme-hover:
    backgroundColor: "{colors.primary-dark-hover}"
  button-compact:
    height: "32px"
    padding: "0 11px"
    rounded: "{rounded.field}"
    typography: "{typography.compact}"
  landing-action:
    backgroundColor: "{colors.landing-signal}"
    textColor: "{colors.surface}"
    padding: "0.82em 1.36em"
    rounded: "{rounded.landing}"
  button-secondary:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "36px"
  button-ghost:
    padding: "0 10px"
    height: "36px"
  button-dark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface-dark}"
    rounded: "{rounded.control}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "8px 12px"
  navigation:
    height: "36px"
    padding: "0 10px"
    rounded: "{rounded.control}"
  rail-action:
    width: "40px"
    height: "40px"
    padding: "0"
  segment:
    height: "30px"
    padding: "0 12px"
    rounded: "{rounded.field}"
    typography: "{typography.compact}"
  segment-selected:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
  fingerprint:
    typography: "{typography.fingerprint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.badge}"
    padding: "2px 8px"
  badge:
    rounded: "{rounded.badge}"
    padding: "2px 8px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "{spacing.card}"
  console:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.console}"
  transport:
    backgroundColor: "{colors.vinyl-black}"
    rounded: "{rounded.panel}"
    padding: "16px"
---

# StemProof Design System

## Overview

**Creative North Star: "The Listening Room"**

A musician publishes stems under dim studio lights. A producer browses the marketplace, mixes three parts, and settles checkout. Later, an editor or client opens the same WAV on a laptop in a bright office or offline room. Everyone needs to hear the mix, find its terms, and read the outcome at a glance. Respect the saved `stemproof-theme` preference, then the system color scheme.

Give the music physical presence. On desktop, the landing page follows a vinyl pressing through ten chapters of scenes. On mobile or coarse-pointer devices, it switches to an animation-free vertical scroll flow. Inside the workspace, the same objects stay within reach: drop a WAV onto the turntable record and the artwork gives way to live waveforms, payment splits, and verification evidence.

**Key Characteristics:**
- Tactile controls on quiet, hairline-divided surfaces
- Mint Emerald against Vinyl Black and warm Paper
- Generative sleeves, registration marks, and real 48 kHz waveform lines

## Colors

### Primary

- **Mint Emerald** (`#059669` accent / `#047857` solid primary button, hover `#066749`) marks primary actions, active navigation items, timeline selection, and focus rings. In dark mode, use `#34d399` (hover `#2dd4bf`) with `#022c22` lettering. On the desktop landing stage, light mode uses `#046646` (hover `#03573c`); mobile landing uses `#047857`. Reserve luminous mint (`#34d399`) for played waveform progress, transport controls, and vinyl center labels.

### Neutral

- **Vinyl Black** (`#101817`) anchors playback decks, sleeve prints, and dark session banners in either theme.
- **Paper** (`#efefeb`) gives the landing page its warm cast, paired with `#0e0e0e` dark chapters. In the workspace, separate elevated cards (`#ffffff` / `#171717`) from the base (`#f9f9f9` / `#0a0a0a`) with faint 1px rules (`#ededed` / `#2a2a2a`).

**The Status Rule.** Pair every semantic color with an explicit word. Green means Pass / Allowed / Compatible, red means Fail / Blocked / Restricted, amber means Unknown / Needs review / Partial fit, and blue carries informational notices. Each status uses a matching translucent background and border token (`--pass-bg`, `--fail-bg`, `--unknown-bg`, `--info-bg`). Keep mint emerald for interaction and illustration.

### Theme pairs

| Role | Light | Dark |
| --- | --- | --- |
| Workspace base and subtle band | `#f9f9f9` and `#fbfbfb` | `#0a0a0a` and `#141414` |
| Console and raised surface | `#ffffff` and `#ffffff` | `#171717` and `#1f1f1f` |
| Ink and hairline | `#262626` and `#ededed` | `#f5f5f5` and `#2a2a2a` |
| Muted and loud borders | `#e8e8e8` and `#e6e6e6` | `#333333` and `#404040` |
| Accent and primary button | `#059669` and `#047857` (hover `#066749`) | `#34d399` (hover `#2dd4bf`) |
| Primary action lettering | `#ffffff` | `#022c22` |
| Pass and Fail | `#047857` and `#bc2020` | `#5cd47f` and `#f05545` |
| Unknown and Information | `#984506` and `#1d4ed8` | `#f0c550` and `#5a8ffc` |

The workspace follows the saved theme preference. The landing page shifts between light Paper and dark `#0e0e0e` bands according to the chapter. Keep the playback transport dark (`#101817`) in both themes.

## Typography

**Display & Body Font:** `Tight` (local `Inter Tight` variable WOFF2 with `Arial, system-ui, sans-serif` fallback)

**Numeric & Identifier Font:** `PlexMono` (local `IBM Plex Mono` TTF with `ui-monospace, 'Cascadia Mono', monospace` fallback)

**Character:** Tight display and UI lettering keeps controls dense and legible. Monospaced tabular figures (`tabular-nums`) align XLM amounts, BPM values, frame positions, digests, and timecodes. Load local font files from `@stemproof/ui` so offline builds stay identical without network access.

### Hierarchy

- **Display** (`Tight`, weight `640`, `18vw` before viewport fitting): Landing masthead (`letter-spacing: -0.03em`).
- **Chapter Heading** (`Tight`, weight `590`, `min(5.3vw, 10vh)` desktop / `clamp(32px, 9vw, 46px)` mobile): Landing story headings.
- **Page Headline** (`Tight`, weight `500`, `32px` desktop / `24px` tablet / `22px` mobile, `1.15` line height): Workspace page titles (`.fc-page-title`).
- **Section Heading** (`Tight`, weight `500`, `20px`, `1.25` line height): Console and band `h2` headings inside `.studio-app`.
- **Card & Report Title** (`Tight`, weight `600`, `15px–18px`): Panel titles, dialog titles, and marketplace card titles.
- **Body** (`Tight`, weight `400`, `16px`, `1.5` line height): Keep explanatory notes (`.room-note`, `.studio-heading p`) within `65ch–70ch`.
- **Label & Topbar Title** (`Tight`, weight `500`, `13.5px`): Primary buttons, sidebar items (weight `450` resting, `500` active), and `.fc-topbar-title`.
- **Compact** (`Tight`, weight `500`, `13px`): Compact controls (`.fc-btn-sm`), segmented tabs, and field labels.
- **Fingerprint & Numeric** (`PlexMono`, `12px` / `0.8rem`, `tabular-nums`): Digests, order IDs, Stellar keys, timecodes, BPM, and XLM amounts.

## Elevation

**The Surface Rule.** Keep the workspace flat. Separate bands with 1px hairlines (`--border-faint`). Give grouped consoles a soft ambient shadow, use stronger directional shadows on lifted vinyl or sleeve prints, and give primary buttons an inset shadow for a pressed edge.

- **Small shadow (`--shadow-sm`):** `0 1px 2px 0 rgba(0, 0, 0, 0.05)` (light) / `0 1px 2px 0 rgba(0, 0, 0, 0.25)` (dark)
- **Console (`.fc-console`):** `0 2px 10px rgba(0, 0, 0, 0.03), 0 12px 32px -12px rgba(0, 0, 0, 0.05)` (light) / `0 8px 30px rgba(0, 0, 0, 0.45)` (dark)
- **Sleeve print (`.sleeve-print`):** `0 1px 1px #0003, 0 4px 10px -3px #0004`
- **Modal / Inspector / Guide (`.inspector`, `.sp-guide`):** `0 24px 64px rgba(0, 0, 0, 0.28)` over a `rgba(0, 0, 0, 0.56)` backdrop with `2px` blur.

## Components

### Controls, fields, and loading states

- **Buttons:** Primary buttons (`.fc-btn-primary`, 36px min-height, 10px corners) use a top vertical sheen, layered mint contact shadow, hover glow lift, and `scale(0.995)` active press. Secondary controls (`.fc-btn-secondary`) use `--alpha-4` fill with a 1px `--alpha-6` inner border (`--alpha-6` / `--alpha-12` on hover). Ghost buttons (`.fc-btn-ghost`) stay transparent until hovered. Compact controls (`.fc-btn-sm`) use 32px min-height and 8px corners; touch viewports (`<= 480px` or `pointer: coarse`) expand interactive targets to `>= 40px` height (`44px` on verifier action pickers). Disabled buttons flatten to `--alpha-3` fill and `--alpha-48` text.
- **Fields and toggles:** `.sp-field` stacks labels 5px–7px above `.sp-input` / `.sp-select` / `.sp-textarea` (`8px 12px` padding, 8px corners, `--alpha-8` border, `--accent` focus ring with `4px` `--accent-12` halo). `.fc-switch` renders a 40px x 22px pill switch backed by a native checkbox.
- **Badges, alerts, and fingerprints:** `.sp-badge` pairs a crisp icon or indicator with a short status word (12px, weight `500`, 6px corners). `.sp-alert` highlights pass/fail/warn/info notices. `.fingerprint` displays full strings up to 20 characters or abbreviates longer digests with an ellipsis and opens a modal inspector for full left-to-right selection and copy.
- **Loading skeletons (`Loading.tsx`):** `Spinner`, `LoadingNote`, `Skeleton` (horizontal shimmer disabled under `prefers-reduced-motion` and `.still`), `ListRowsSkeleton`, `PageSkeleton` (`panel`, `projects`, `mix`, `listening`, `workspace`), and `WorkspaceShellSkeleton` mirror the real layout skeleton without shifting layout.

### Navigation, shell, and routes

Keep the sticky 64px `.fc-topbar` above a centered 1130px `.fc-frame` (960px `.cr.fc-frame` on Client Review), framed by 1px vertical hairlines and corner `.fc-tick` registration marks when container width exceeds `1154px`. Desktop bands use `24px 28px` padding (`18px 14px` at `<= 900px`).

- **Sidebar & Rail:** The 256px `.fc-sidebar` holds the `StemProof` brand mark and a single `Workspace` navigation group with eight destinations: `Marketplace` (`#marketplace`), `Studio` (`#studio`), `Projects` (`#projects`), `Library` (`#library`), `Publish` (`#publish`), `Dashboard` (`#dashboard`), `Verify` (`#verify`), and `Demo` (`#listen`). Active rows (36px high) receive `--accent-8` tint, `--accent-solid` lettering, and a miniature 12px waveform indicator. Collapsing switches to a 60px rail of 40px icon buttons while keeping accessible labels and tooltips. At `<= 900px`, navigation moves into a modal `.fc-drawer` dialog.
- **Topbar Wallet & Theme Controls:** Connected Studio routes display `Stellar Testnet` on the left and `WalletBar` (`.sp-topbar-pill` with `.sp-wallet-dot` status dot, XLM balance readout, and wallet picker modal supporting both the one-click auto-funded Testnet session wallet and external Stellar wallets), `Help`, and the light/dark theme toggle on the right.
- **Standalone & Focused Shells:** `#review/<token>` (`ClientReview`) and offline `verifier.html` omit the workspace sidebar (`groups={[]}`) and show a compact `.offline-brand-bar` in the topbar. `#editor` (`RecutPanel`) opens inside the Studio frame for permitted 6-second recuts.

### Marketplace & musician profile

- **Discovery header & filter bar (`.mp-filters`):** Instrument slot filter pills (`All`, `Drums`, `Bass`, `Keys`) with `Instrument` icons sit beside search (`.mp-search-wrap`), view tabs (`All`, `Favorites`, `Collections`), a 5-column `.mp-filter-grid` (Genre, Min BPM, Max BPM, Key, Max XLM — collapsing to 3 columns at `<= 920px` and 2 columns at `<= 580px`), and permission checkboxes (`Trim`, `Offset`, `Gain`, `Mute`, `Recut`).
- **Stem cards (`.mp-grid`, `.mp-card`):** 2-column grid (1 column at `<= 920px`) of 12px-radius cards featuring a 56px `SleevePrint` with an overlaid corner `.mp-play-btn`, title + `.mp-slot-pill`, clickable `.mp-artist-link` opening the wide `MusicianProfile` inspector, XLM price + duration, BPM/key/genre `.mp-tag` chips, permission badges, inline `.mp-audition-bar` progress track during playback, favorite/collection toggles, and `Add to studio`.

### Studio, compatibility, publish, and producer workspace

- **Timeline & Transport (`.mix`, `timeline.css`):** Three horizontal track rows (Drums, Bass, Keys) pairing `.mix-credit` pickers and metadata (`BPM`, `Key (Camelot)`, locked-rule tags) with 48 kHz waveform canvases (`.mix-wave`), draggable `.mix-range` trim handles, a moving `.mix-head` playhead, per-track gain/start/in/out/mute controls, a real-time `.mix-level` peak/clipping meter, and an expandable `.mix-matrix-table` for sample-exact frame and Q16 gain edits.
- **Compatibility Rail & Conflict Recovery (`.sg-compat-rail`, `.sg-conflict-panel`):** Beneath the timeline, slot tabs switch companion recommendations in a 2-column `.sg-compat-grid` where each `.sg-compat-card` pairs a `.sg-compat-score` pill (`pass` >= 85%, `warn` < 85%, `fail` restricted), permission status badge, musical/legal reasons, and `Use in <Slot>`. Whenever an edit violates a stem's signed permissions, `.sg-conflict-panel` highlights the conflict with ranked compatible replacements and one-click `Swap to <Title>` actions that preserve untouched tracks.
- **Publish (`.sg-publish`):** Two-column layout (audio drop, waveform, `.sg-analysis-bar` with estimated BPM/Key/Energy/Peak dBFS/LUFS, and metadata on the left; price, slot, UTC dates, permission checkboxes, agreement text, and `.sg-readiness` checklist with clickable `.sg-missing-chip` focus jumpers on the right). Below `880px`, switches to a two-step panel toggle.
- **Musician Dashboard (`.md-*`):** Summary `.md-totals` strip (earned XLM, active/total listings, best sellers), inline `.md-editor` profile form, `.md-listing` rows with inline `.md-confirm` unlisting and replacement-term links, and responsive `.md-history` sales table (collapsing into stacked cards below `600px`).
- **Projects Drawer, Library & Review Share (`.pw-*`):** `Projects` opens a right-aligned `.pw-drawer` modal dialog for switching, creating, renaming, duplicating, or deleting browser-local projects, browsing the `.pw-history` vertical timeline of saved mix versions, and inspecting `.pw-compare` diff tables with `.pw-changed` highlights. `Library` renders `.pw-license` cards with UTC license windows, expiration badges, `License again`, and `Re-export WAV`. `ReviewShareModal` lets producers select up to six saved versions, optionally attach a verified licensed WAV, set expiry, copy the `#review/<token>` link, and poll feedback live.

### Verifier, client review, and guided demo

- **Offline / Local Verifier (`#verify`, `Review.tsx`):** Before files load, `.opening` pairs a two-column split: Master A `.record-drop` inside `<SoundField scene="mix">` (lifted disc on hover, mint dashed outline on drag, plus `Open WAV` and `Compare another mix`) on the left, and the 3-step `.review-steps` checklist on the right. Once loaded, `.console-masters` (stacking at `760px`) and `.console-player` present the `Listen` / `License & splits` segmented switch, the dark `#101817` `.transport` deck (38px `#34d399` play button, timeline scrubber, soloable `.tracks`), `.review-next` contextual pass/alert banners with `MessageCopy`, and the `.decision-sheet` 2-column clearance grid (`.decision-grants`, stacking at `720px`) above collapsible `Checks`, `Payments`, and `Agreements` tabs.
- **Client Review (`#review/<token>`, `ClientReview.tsx`):** Centered `960px` `.cr.fc-frame` with `SleevePrint` header, version selector pills (`V1 · ...`), dark `.transport` deck with `.cr-marker` comment pins positioned along the waveform, 2-column `.cr-columns` feedback and approval form, and `.cr-delivery` download/verify bar when authorized.
- **Guided Demo (`#listen`, `Listening.tsx`):** 3-step progress bar (`1. Listen`, `2. Compare`, `3. Switch campaign`), Master A / Master B vinyl track cards, `Campaign A` / `Campaign B` brief switch, 1-sample tamper toggle, scenario checks, and offline replay kit downloads.

### Artwork and sleeves

Use the three-loop `Mark`, instrument line icons (`Drums`, `Bass`, `Keys`), and generative `SleevePrint` tiles derived from campaign, order, edition, or stem identifiers. Sleeves use 52px–64px prints in reports, headings, and marketplace cards (34px overlapping prints in master comparison, 38px–44px in compact rows). Keep generative sleeves, `.record-crate`, and `SoundField` contour graphics decorative and out of the keyboard tab order (`aria-hidden="true"`).

### Motion and landing experience

- **Workspace Motion:** Keep routine feedback crisp (`200ms ease` for colors and borders, `150ms cubic-bezier(0.215, 0.61, 0.355, 1)` ease-out, `320ms cubic-bezier(0.165, 0.84, 0.44, 1)` spring reveals, `50ms` active press scale).
- **Record Split Transition (`RecordSplit.tsx`):** On desktop viewports crossing between the Landing page and Workspace routes, two tilted (`-12deg`) vinyl halves close in `530ms`, swap the route behind the closed seam, hold for the first `12%` of the `670ms` opening phase, and part. Skip the split whenever `prefers-reduced-motion: reduce` matches, `.still` (`sp-still` in localStorage) is enabled, or the viewport is compact (`<= 759px` or `pointer: coarse`).
- **Desktop vs. Mobile Landing:** Desktop uses fixed-stage 3D vinyl pressings, interactive tape recorder (`Chapter 4`), gatefold triptych, and chapter nav across 10 chapters (`1270svh`). Below `759px` or on coarse pointers, `MobileLanding` renders static vertical `.m-band` sections with native scrolling, zero transitions/animations, and a fixed `.m-dock` play/step bar.

## Do's and Don'ts

### Do
- Do keep the current recording, active task, permissions, and verdict visible together.
- Do replace empty-state illustrations with live waveforms, compatibility guidance, and verification evidence once files or stems load.
- Do pair every status color with an explicit label (`Pass`, `Fail`, `Unknown`, `Allowed`, `Blocked`, `Compatible`, `Restricted`).
- Do verify both light and dark themes, keyboard focus, `prefers-reduced-motion` / `.still`, and narrow mobile layouts (`390px`).

### Don't
- Don't use generic SaaS layouts, repeated feature cards, or decorative statistics.
- Don't use wordy instructions where a clear action label or inline readiness chip works.
- Don't build dashboards that resemble crypto trading terminals.
- Don't present generated sleeve art or audio previews as proof of a match, payment, or rights clearance.
