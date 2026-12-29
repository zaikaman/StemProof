# Full Orbit submission checklist

- Check the [brief](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) and [rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules) before submission. Publish the reviewed source on main and confirm anonymous access to the submitted revision.
- From a clean checkout, run `node demo.mjs -Check` and `pnpm demo`. Follow the [rehearsal](../demo/rehearsal.md) without a wallet. Check the two campaigns, one-sample change, six-second cut, three transfers, exported PDF and offline private proof.
- Run [source tests](testing.md), confirm CI on the submitted commit and compare the package checksums. Review licenses, secret scanning and [key governance](../operations/plonk.md).
- Run `node scripts/verify-testnet.mjs --hosted` and open the [seven transaction links](transactions.md). Check the [hosted demo](https://stemproof.vercel.app/#listen) from a new session.
- Use [the submission text](../../DORAHACKS.md). Label the network as Testnet and distinguish replay from connected checkout. Disclose project-controlled accounts, the public test witness and outstanding independent review. Omit recordings that show a different release.

## Interrupted order on Stellar Testnet

Before a live recovery rehearsal use [the isolated recovery procedure](../acceptance/gate-a-recovery.md). Never reset production data. Restore a paid order by its original identity and transaction hash. A replay is not a second checkout.
