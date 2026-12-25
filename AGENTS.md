# StemProof's primary goal

StemProof is built specifically to **win [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)**. Evaluate every decision about scope, architecture, dependencies, UX, tests, documentation, demos and release against all four judging criteria. Aim for 100/100. For each significant change, identify which scores it improves, what it risks elsewhere and how judges can verify the improvement by the deadline. Prioritize the largest verifiable gain across the rubric. Protect the working demo when tradeoffs are close.

## Judging criteria

| Criterion | What to demonstrate |
| --- | --- |
| Working product (30 points, wins ties) | Rehearse from a clean clone. Verify the README promises, trace one Stellar checkout to three musician payouts and check the delivered WAV offline. Fix broken steps before expanding scope. |
| Innovation (25 points) | Explain what existing Stellar tools leave unsolved. Show two identical mixes with genuine purchases for different campaigns. Switch the independent brief offline and show why the passing file changes while both payments remain valid. |
| Market fit (25 points) | Show how producers and editors avoid delivering the wrong license to a client. Demonstrate the campaign mismatch offline and export the evidence a client needs. |
| Code quality (20 points) | Make the payment and verification logic easy to audit and extend. Document trust assumptions, keep builds reproducible and test rollback, tampering and missing evidence across the CLI and browser. |

For hackathon audits, assume one operator using the project-controlled demo accounts. Focus on reproducible product issues and fixes. Leave recruitment, interviews and adoption studies out of scope unless explicitly requested. Do not treat their absence as a defect, release blocker or automatic score deduction. Describe rehearsals accurately and make no unsupported claims about demand or time saved.

## Full Orbit submission rules

- Check the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [official rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) before release. The [ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) and [resources](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources) are optional. Add technology only when it improves a judged outcome.
- Prepare a public GitHub, GitLab or Bitbucket repository with full source and a README explaining the product and its users. Keep the How to run section current with setup, required environment variables without secrets and one tested demo command (`pnpm demo`). A live link can satisfy the run requirement. Video is optional.
- Provide verifiable Stellar testnet or mainnet contract IDs or transaction hashes. Label the network and distinguish historical replay from live activity. Judges give no credit for unverifiable claims. Disclose incomplete work, respect licenses and protect private data. Never manipulate judging or fabricate or borrow evidence.

<!-- SPECKIT START -->
Use the [2026 Stellar & Dual-Network plan](specs/stellar-2026-dual-network/plan.md), [task checklist](specs/stellar-2026-dual-network/tasks.md) and [rehearsal](specs/stellar-2026-dual-network/quickstart.md) for the current feature increment (absorbs `specs/dual-network/plan.md`).
Use the [Marketplace Platform plan](specs/marketplace-platform/plan.md), [task checklist](specs/marketplace-platform/tasks.md) and [rehearsal](specs/marketplace-platform/quickstart.md) for the completed marketplace baseline.
Read the [v1 implementation plan](specs/verify-music-licenses/plan.md) for the technology stack, project structure, build sequence and validation gates.
Use the [quickstart](specs/verify-music-licenses/quickstart.md) for PowerShell checks and the offline rehearsal.
<!-- SPECKIT END -->

## Git Branch Policy

Work only on the `main` branch. Do not create, switch to, or use feature, release, or other working branches. Keep specifications, plans, implementation, documentation, and commits on `main`.

## UI work in every session

1. Use Taste (`design-taste-frontend` from Leonxlnx/taste-skill) for UI design, implementation and review. Prefer the project copy in `.agents/skills/design-taste-frontend/`. For in-app tools use its workspace guide and dashboard direction. Reserve the public-site workflow for marketing pages.
2. Read [PRODUCT.md](PRODUCT.md) and [the visual references in DESIGN.md](DESIGN.md#workspace-visual-references) before editing. Open the closest reference image and its linked component. For layout work, inspect both desktop and phone examples. Treat the multitrack studio as the quality bar across the app, including offline views.
3. Identify the user's main action, what needs to stay visible and what can open on demand. Reuse `@stemproof/ui` and the shared theme. Give each new surface an idea specific to its musical task. Keep that idea useful once real content loads.
4. Follow the [rendered UI review](DESIGN.md#rendered-ui-review) before finishing. Exercise the changed flow, inspect open states and fix issues you find. Report what you actually checked and any gaps. Keep the reference images stable unless the user approves a new direction.

## Coding Rules
- Use the find-docs skill when you need up-to-date documentation.
- Do not write mock or fake code, or hardcode anything, everything must be production-ready and real.
- Do not use emojis anywhere, docs, frontend code, no where.
- Do not commit anything yourself, unless the user asks for it or approves.
- Do not use subagents yourself, unless the user asks for it or approves.
- The database in the .env is the production database, do not delete any data in it.
- Make sure everything passes CI before finishing.
- The app does not need backward compatibility or legacy stuff, simply because it's a brand new app and there are no existing users yet.

## Output Style
- Answer concisely. No preamble, no recap, no filler, no closing questions.
- Show code/diffs directly. Only explain non-obvious decisions.
- Do only what was asked; do not add unrequested refactors or extra features.
