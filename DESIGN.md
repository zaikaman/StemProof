---
name: StemProof
description: Music licensing and offline WAV review in The Listening Room.
colors:
  primary: "#059669"
  primary-bright: "#10b981"
  primary-hover: "#047857"
  primary-dark: "#34d399"
  primary-dark-hover: "#2dd4bf"
  primary-dark-ink: "#022c22"
  playback: "#34d399"
  vinyl-black: "#101817"
  paper: "#efefeb"
  base: "#f9f9f9"
  surface: "#ffffff"
  ink: "#262626"
  rule: "#ededed"
  base-dark: "#0a0a0a"
  surface-dark: "#171717"
  ink-dark: "#f5f5f5"
  rule-dark: "#2a2a2a"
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
  badge: "6px"
  field: "8px"
  control: "10px"
  card: "16px"
  console: "20px"
  pill: "999px"
  landing: "40px"
spacing:
  tight: "6px"
  small: "8px"
  group: "12px"
  card: "18px"
  band: "24px"
  gutter: "28px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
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
    backgroundColor: "{colors.primary}"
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
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "8px 11px"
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
    padding: "2px 7px"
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
    rounded: "{rounded.control}"
    padding: "16px"
---

# StemProof Design System

## Overview

**Creative North Star: "The Listening Room"**

A producer works under dim studio lights. The next morning an editor opens the same WAV on a laptop in a bright office. Both need to hear the mix, find its terms and read the outcome at a glance. Respect the saved theme, then the system preference.

Give the music physical presence. The landing page follows a vinyl pressing through a sequence of scenes. The workspace brings the same objects within reach. Drop a WAV on the record and the artwork gives way to the actual audio and evidence.

**Key Characteristics:**
- Tactile controls on quiet surfaces
- Oscilloscope Teal against Vinyl Black and Paper
- Generative sleeves, fine grids and precise waveform lines

## Colors

### Primary

- **Mint Emerald** (`#059669` light / `#10b981` bright) marks the primary action, current selection and focus. Use `#34d399` (hover `#2dd4bf`) with `#022c22` lettering in dark mode. Reserve luminous mint (`#34d399`) for the played portion of audio, the transport and vinyl labels.

### Neutral

- **Vinyl Black** (#101817) anchors the player, sleeve prints and project banners in either theme.
- **Paper** (#efefeb) gives the landing page its warm cast. In the workspace, separate surfaces from the base with faint one-pixel rules.

**The Status Rule.** Pair every outcome with a word. Green means Pass, red means Fail and amber means Unknown. Blue carries information. Keep mint emerald for interaction and illustration.

### Theme pairs

| Role | Light | Dark |
| --- | --- | --- |
| Workspace and console | #f9f9f9 and #ffffff | #0a0a0a and #171717 |
| Ink and hairline | #262626 and #ededed | #f5f5f5 and #2a2a2a |
| Action and hover | #059669 and #047857 | #34d399 and #2dd4bf |
| Action lettering | #ffffff | #022c22 |
| Pass and Fail | #047857 and #bc2020 | #5cd47f and #f05545 |
| Unknown and information | #984506 and #1d4ed8 | #f0c550 and #5a8ffc |

The workspace follows the theme preference. The landing page changes tone with the story. Keep the playback deck dark in either theme.

## Typography

**Display Font:** Inter Tight (with Arial)

**Body Font:** Inter Tight (with system-ui)

**Numeric Font:** IBM Plex Mono (with ui-monospace)

**Character:** Tight lettering keeps actions compact. Monospaced figures align amounts and timecodes.

### Hierarchy

- **Display** (Inter Tight, 640, 18vw before fitting): Fit the landing masthead to both viewport dimensions.
- **Headline** (Inter Tight, 580, 1.15 line height): Identify the active task. Report titles use a smaller, firmer cut (600, 18px).
- **Body** (Inter Tight, 16px, 1.5 line height): Keep explanatory paragraphs within 65 to 75 characters per line. Keep action labels compact (540, 13.5px).
- **Numeric** (IBM Plex Mono, 0.8rem): Align times, amounts and identifiers. Keep full values available in the inspector. Load the local font files for offline use.
- **Fingerprint** (IBM Plex Mono, 12px, 1.35 line height): Keep abbreviated identifiers compact in tables.
- **Compact** (Inter Tight, 13px, 540): Label file actions and mode switches. The studio top bar uses a separate 13.5px title at weight 580.

## Elevation

**The Surface Rule.** Keep the workspace flat. Separate bands with hairlines. Give an audio console a soft ambient shadow and use stronger directional shadows where sleeves overlap or a record lifts. Primary controls use an inset shadow to suggest a pressed edge.

- **Console** `box-shadow: 0 2px 10px rgba(0, 0, 0, 0.03), 0 12px 32px -12px rgba(0, 0, 0, 0.05)`
- **Sleeve** `box-shadow: 0 1px 1px #0003, 0 4px 10px -3px #0004`
- **Selected segment** `box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08)`
- **Dark console** `box-shadow: 0 8px 30px rgba(0, 0, 0, 0.45)`

## Components

### Controls and fields

Use a rounded primary button (36px high, 10px corners) with a top vertical sheen, layered mint contact shadow, hover glow lift, and dual-speed press scale (0.995 in 50ms) for the main action. Secondary controls use a faint fill (`alpha-4` to `alpha-6`) with an inset 1px border (`inside-border`). Ghost buttons keep their surroundings visible. Compact controls (32px high, 8px corners) suit file rows. Disabled controls use quiet flat `alpha-3` fill and `alpha-48` text.

Keep field labels above inputs with a small gap (5px). Give inputs a fine border (`alpha-8`), hover tint (`alpha-2`), crisp mint focus ring, and room for the value (8px by 12px padding). Pair file drops with keyboard-accessible pickers. Use compact badges (6px corners) with crisp micro-icons for named states.

### Navigation and layout

Keep the top bar (64px) above a centered workspace (1130px maximum). The sidebar (256px) collapses to a rail. At 900px and below, use the mobile drawer. Give desktop bands 24px by 28px padding and narrow bands 18px by 14px. Use cards (16px corners) for independent items and consoles (20px corners) for grouped tools.

Start each workspace destination with `fc-page-title` in the first band. Keep adjacent actions in `fc-page-head` and put progress below the title. Limit the width of supporting paragraphs within the band so the heading stays aligned when switching pages. Reserve the larger welcome composition for the first visit and task guide.

- **Expanded sidebar** uses 36px rows. The current destination gets mint emerald lettering, a compact waveform, and an 8% (light) or 12% (dark) mint tint, with `0.98` active press scale.
- **Collapsed rail** centers 40px icon targets in 60px. Keep accessible names when hiding labels. The mobile drawer retains text labels and closes with Escape.
- **Touch navigation** gives each destination at least 44px of height. Keep keyboard focus inside the open drawer and return it to the menu button on dismissal.
- **Responsive consoles** stack the studio stem columns at 960px, the verifier masters at 760px and the two-column studio form fields at 720px. Keep the project steps in two columns on phones.

### Mode switches and evidence

- **Segmented controls** group related views such as Listen and License & splits. Set 30px buttons into a 3px inset with 2px gaps. Hover strengthens the text. The pressed option gains a solid surface and a shallow shadow. Allow wrapping on small screens.
- **Fingerprints** show the full value through 20 characters. Beyond that, show the first and last eight around an ellipsis. Hover strengthens the border. Open the inspector to compare the full left-to-right value and copy it. Keep it selectable if clipboard access fails.
- **Status badges** pair a symbol with a short label (12px, weight 560). Keep Unknown visible when a required input is missing. Show the next action beside the verdict.

### Artwork and playback

Use the three-loop mark on records and the signature. Draw decorative curves in empty space. Derive sleeves from the relevant campaign, order or edition identifier. Sleeve patterns are decorative and can repeat. Retain the actual identifier and comparison result. Use real audio samples for the player waveform and show progress with both a moving playhead and color.

- **Empty verifier** accepts a single WAV for Master A. The record lifts on hover. A drag adds a tinted surface and a dashed inset outline. Keep Open WAV and Compare WAV available independently.
- **Reviewer** starts with a three-step checklist and a record sliding out of its sleeve. Once a method is chosen, keep the checklist available beside the method switch and give its space to the form. Switching methods preserves work in this view. Show full signing keys and payout addresses for the final read-back.
- **Empty workspaces** use a stack of sleeves for Projects, paired records for local Team and a cassette for Requests. Keep these illustrations out of the tab order and let them recede when the tools need the space.
- **Playback deck** puts a 38px circular play control beside the elapsed time. Tint the played samples mint, keep the remainder muted and outline the focused timeline. A soloed track gains a teal tint and an Unsolo action. On phones the timeline gets its own row.
- **Sleeves** use a 52px square print in reports. Projects and briefs share the campaign ID. Order history, checkout and receipt use the order ID. Reports use the edition digest. Comparison uses the PCM digest so two editions with identical audio can share a print.
- **Landing action** uses a 40px radius, a diagonal arrow and type that scales from 15px to 20px. On hover, shift the arrow 2px up and right. Keep this larger silhouette on the landing page.

### Motion

Keep routine feedback crisp (`200ms ease` for colors/borders, `100ms` resting / `50ms` active for tactile press scale, and `320ms cubic-bezier(0.165, 0.84, 0.44, 1)` for spring reveals). The vinyl split closes in 530ms and opens in 670ms when crossing between the landing page and workspace. Swap the route under the closed record. Skip the split for reduced motion and keep navigation between tools immediate.

The seam tilts by 12 degrees. Hold the closed position for the first 12% of the opening phase, within the 1.2-second total. If motion is cancelled, release navigation. Under reduced motion, keep chapter selection, file picking and playback available without decorative movement.

## Do's and Don'ts

### Do
- Do keep the current recording, task and outcome visible together.
- Do replace the empty-state illustration with the loaded mix and its evidence.
- Do check both themes, keyboard focus, reduced motion and narrow layouts.

### Don't
- Don't use generic SaaS layouts, repeated feature cards or decorative statistics.
- Don't use wordy instructions where a clear action label works.
- Don't build dashboards that resemble crypto trading terminals.
- Don't present generated artwork as evidence of a match or a payment.
