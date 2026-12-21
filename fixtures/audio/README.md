# Catalog and demo cues

Original deterministic synthesis by the StemProof fixture generator, created for redistribution with these demo fixtures. No sampled recordings, external performers or third-party compositions. The three historical purchases remain tied to the 15-second 120 BPM cue with fictional slot aliases Pulse (drums), Sub (bass) and Glass (keys). Those aliases identify sounds only. They do not identify enrolled musicians or authorize transactions.

## Historical 15-second cue

Run `node scripts/fixtures/audio.mjs` from the root to regenerate the cues. The [index](../index.json) records SHA-256 and absolute PCM peaks. All three parts are 720,000 mono PCM16 frames at 48 kHz. The preview is their unclipped unity sum in both channels. Note envelopes ramp in and out. The first 288,000 frames span three complete bars at 120 BPM. Listened to 16 kHz mono previews of all three solos, the mix and the first six seconds before edition signing. The kick and backbeat remain distinct from the low bass and short syncopated chords. The three-bar cut ends cleanly. No obvious clicks. Individual preview review followed the checkout signatures. Independent human playback remains pending.

## Expanded catalog cues

Eight additional original cues extend the marketplace and are signed into [catalog.json](../catalog.json). Each cue has its own mono PCM16 48 kHz WAV, its own signed standing grant and its own granted permission set. They cover 70 to 126 BPM, seven additional genre labels, 16 to 45 second lengths, half-step prices from 2 to 8 XLM and all six edit-permission combinations. Each musician signature grants only the edits marked in its signed grant. The demo license text states that the cue is original deterministic synthesis created for StemProof fixtures, with no samples or third-party material. The signing accounts are funded Testnet demo accounts. Fictional names do not identify real performers.

| Cue | Artist | Slot | Genre | BPM | Key | Length | Price | Granted edits |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Dusty Break | Nia | Drums | Hip-Hop | 88 | F minor | 24 s | 2.5 XLM | All edits |
| Peak Hour | Nia | Drums | House | 126 | A minor | 16 s | 2 XLM | No trim |
| Half-Time Halls | Maya | Drums | Cinematic | 72 | D minor | 30 s | 4 XLM | No mute |
| Roundhouse | Mateo | Bass | Funk | 110 | D minor | 18 s | 3 XLM | All edits |
| Slow Tide | Mateo | Bass | Lo-Fi | 84 | F major | 28 s | 2 XLM | No offset |
| Golden Chords | Sofia | Keys | Soul | 96 | G major | 20 s | 3.5 XLM | No recut |
| Glass Pad | Sofia | Keys | Ambient | 70 | C minor | 45 s | 8 XLM | No gain |
| Rainy Window | Imani | Keys | Lo-Fi | 92 | F major | 26 s | 2.5 XLM | All edits |

Run `node scripts/fixtures/catalog-additions.mjs` from the root with the operator Testnet accounts to re-sign these catalog entries. The generated audio is deterministic; re-running the signing script produces the same catalog. The new payee accounts are funded on Testnet so checkout transfers work. Keep their seed phrases outside the repository.

## Arrangement packs

The bundled Testnet catalog contains 72 recordings. Four belong to First Session, eight are individual cues from the table above and 60 form the 20 packs below. The [arrangement grants](../arrangement-catalog-additions.json) use the multitrack checkout contract. The aliases and payout accounts are project-controlled. A signature grants permission under the stated terms. It does not demonstrate a purchase.

In Marketplace, select a pack and audition the parts. Add all three to the same Studio project at zero to hear the arrangement. Each pack uses three payout wallets. Check the edit restrictions before changing a clip. In Night Ferry, Cabin Lights locks gain and fades while Pier Four and Slipstream allow both.

| Pack | Sound | Tempo and key | Parts |
| --- | --- | --- | --- |
| Iron Pass | Cinematic percussion | 80 BPM, D minor | Gate Drums, Chain March, Under Siege |
| Tape Room | Lo-fi session | 84 BPM, F major | Felt Dust, Pocket Change, Bent Corners |
| Night Ferry | Electronic house | 124 BPM, A minor | Pier Four, Slipstream, Cabin Lights |
| Salt Flats | Ambient soundscape | 64 BPM, C minor | Distant Buoy, Blue Horizon, Deep Current |
| Paper Theatre | Piano and strings | 90 BPM, G major | Folded Wings, Velvet Curtain, Stage Left |
| Side Street | Funk groove | 108 BPM, E minor | Heel Click, Rubber Sole, Hot Mustard |
| Daybreak | Advertising cue | 96 BPM, C major | Fresh Start, Open Road, Sunroof |
| Signal | Sonic branding | 100 BPM, D major | Switch On, Lock In, Three Sparks |
| Moon Gate | Japanese | 76 BPM, D minor | Lantern Steps, Silk Bridge, Bamboo Mist |
| Sky Guard | Cinematic | 112 BPM, E minor | Titan March, Rising Fleet, Solar Crest |
| First Snow | Neo Classical | 68 BPM, F major | Snowfall, Wool Blanket, Quiet Letter |
| Last Train | City Pop | 104 BPM, A major | Neon Crossing, Rush Line, Station Glow |
| Cold Corridor | Horror | 60 BPM, C minor | Loose Wire, Below Ground, Exit Light |
| Pixel Sprint | Chiptune | 144 BPM, G major | Token Drop, Power Cell, Extra Heart |
| After Rain | Jazz | 86 BPM, Bb major | Velour, Cellar Walk, Table Nine |
| Heat Index | Afrobeats | 106 BPM, B minor | Palm Shade, Low Sun, Lime Peel |
| Redline | Synthwave | 118 BPM, A minor | Ignition, Tail Lights, Fast Lane |
| High Mesa | Western | 92 BPM, E minor | Trail Dust, Saddle Bag, Copper String |
| Sub Level | Trap | 140 BPM, F minor | Split Hats, Pressure, Night Watch |
| Clear Water | Ambient | 72 BPM, C major | Dew Point, Still Pool, Morning Air |

The [additional scores](../../scripts/fixtures/styles.mjs) and [instrument voices](../../scripts/fixtures/style-voices.mjs) cover Moon Gate through Clear Water. These are original synthesized interpretations. For a quick Supervisor rehearsal, try “Japanese music with flute” (Moon Gate), “Marvel music” (heroic orchestral music from Sky Guard) and “something soft with piano” (First Snow). Check the selected instruments, tempo, price and permissions before building a mix. Film references describe musical qualities only. No soundtrack audio is included.

The [scores and synthesizer](../../scripts/fixtures/packs.mjs) render mono 48 kHz PCM16. Signal lasts one bar. The others last four. Each part peaks at 10,400 or less so the unity sum fits PCM16. Run the following in a disposable checkout to render the 60 files without signing keys.

```powershell
node --input-type=module -e "import {renderPacks} from './scripts/fixtures/packs.mjs'; renderPacks()"
git diff --exit-code -- fixtures/audio
```

Only the operator needs the existing local Stellar identities to run the [signer](../../scripts/fixtures/arrangement-catalog-additions.mjs). Startup verifies the committed audio and grants. Pack names, covers, profiles, tempo and key are descriptive metadata outside the signed terms. Renew expiring grants before further live rehearsals.
