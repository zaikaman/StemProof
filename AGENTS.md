# StemProof's primary goal

StemProof is built specifically to **win [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)**. Evaluate every decision about scope, architecture, dependencies, UX, tests, documentation, demos and release against all four judging criteria. Aim for 100/100. For each significant change, identify which scores it improves, what it risks elsewhere and how judges can verify the improvement by the deadline. Prioritize the largest verifiable gain across the rubric. Protect the working demo when tradeoffs are close.

## Judging criteria

| Criterion | What to demonstrate |
| --- | --- |
| Working product (30 points, wins ties) | Rehearse from a clean clone. Verify the README promises, trace one Stellar checkout to three musician payouts and check the delivered WAV offline. Fix broken steps before expanding scope. |
| Innovation (25 points) | Explain what existing Stellar tools leave unsolved. Show two identical mixes with genuine purchases for different campaigns. Switch the independent brief offline and show why the passing file changes while both payments remain valid. |
| Market fit (25 points) | Show how producers and editors avoid delivering the wrong license to a client. Compare real review sessions against ordinary folders. Report measured time, errors, sample size and willingness to use StemProof. |
| Code quality (20 points) | Make the payment and verification logic easy to audit and extend. Document trust assumptions, keep builds reproducible and test rollback, tampering and missing evidence across the CLI and browser. |

## Full Orbit submission rules

- Check the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [official rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) before release. The [ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) and [resources](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources) are optional. Add technology only when it improves a judged outcome.
- Prepare a public GitHub, GitLab or Bitbucket repository with full source and a README explaining the product and its users. Keep the How to run section current with setup, required environment variables without secrets and one tested demo command (`pnpm demo`). A live link can satisfy the run requirement. Video is optional.
- Provide verifiable Stellar testnet or mainnet contract IDs or transaction hashes. Label the network and distinguish historical replay from live activity. Judges give no credit for unverifiable claims. Disclose incomplete work, respect licenses and protect private data. Never manipulate judging or fabricate or borrow evidence.

<!-- SPECKIT START -->
Use the [Marketplace Platform plan](specs/marketplace-platform/plan.md), [task checklist](specs/marketplace-platform/tasks.md) and [rehearsal](specs/marketplace-platform/quickstart.md) for the current feature increment.
Read the [v1 implementation plan](specs/verify-music-licenses/plan.md) for the technology stack, project structure, build sequence and validation gates.
Use the [quickstart](specs/verify-music-licenses/quickstart.md) for PowerShell checks and the offline rehearsal.
<!-- SPECKIT END -->

## Git Branch Policy

Work only on the `main` branch. Do not create, switch to, or use feature, release, or other working branches. Keep specifications, plans, implementation, documentation, and commits on `main`.

## Coding Rules
- Use the find-docs skill when you need up-to-date documentation.
- Do not write mock or fake code, or hardcode anything, everything must be production-ready and real.
- Use the impeccable skill when you're working with UI tasks, and make sure your UI work stays consistent with the rest of the app's design, we want users to feel like they're using a real product and a masterpiece of art at the same time.
- Do not use emojis anywhere, docs, frontend code, no where.
- Do not commit anything yourself, unless the user asks for it or approves.
- Do not use subagents yourself, unless the user asks for it or approves.
- The database in the .env is the production database, do not delete any data in it.
- Make sure everything passes CI before finishing.
- The app does not need backward compatibility or legacy stuff, simply because it's a brand new app and there are no existing users yet.
