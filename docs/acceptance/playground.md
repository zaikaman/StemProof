# Historical Playground Testnet evidence

> This is a dated evidence record from the retired five-role Playground and hosted signer design, tested on December 17, 2026. It does not describe the current product or provide a reproducible current rehearsal. Use the [Marketplace quickstart](../../specs/marketplace-platform/quickstart.md), [Marketplace plan](../../specs/marketplace-platform/plan.md), and [trust guide](../operations/full-orbit-trust.md) for current behavior.

## Recorded checkout results

The historical rehearsal used Chromium, PostgreSQL 17, a local object directory, and a workspace signing service with an ephemeral issuer. One operator controlled all five wallets. These are historical Testnet observations; they are not current CI results or a current release claim.

The deployed [checkout contract](https://lab.stellar.org/r/testnet/contract/CAOVXXJVZ5LMXMO6S2YRCVTW6FNKNLXHSQ7UVS3LLO5AY5IRHCSTPF7V) matched the enrolled WASM hash at ledger 6294553 on protocol 30, epoch `testnet-p30-20261217`.

| Run | Setup | Approval to proof | Total to offline pass | Balance changes in test XLM | Ledger |
| --- | ---: | ---: | ---: | --- | ---: |
| Original | 15.97 s | 313.275 s | 371.916 s | 2 / 3 / 4 | 6296080 |
| Drums repriced | 16.092 s | 433.412 s | 491.686 s | 2.5 / 3 / 4 | 6296131 |
| Bass gain changes declined | 17.791 s | 307.091 s | 369.366 s | 2 / 3 / 4 | 6296149 |

The balance order was drums, bass, keys. All three offline reviews passed. Timings include setup, wallet and payment steps, archive delay, signing, encrypted delivery, client review, and the offline check. The SHA-256 values cover the complete signed private WAV files.

- **Original:** [funding](https://stellar.expert/explorer/testnet/tx/a7c52838e52739900c14dc6d86dd0a4df4a8817935c85c09cbc70d3cdf918f1c), [activation](https://stellar.expert/explorer/testnet/tx/3372900d822a3ccd3be9d1da2d478bdaab801a2a8ec78d1b69ec29ddc232fda3), [checkout](https://stellar.expert/explorer/testnet/tx/60120e317bc34d183cb3f64a4db5dfe3945fa29463ab69793c3715ce74b40206); WAV SHA-256 `6beab31935a0c40adaa3bcaeac317c90fe64df85d1ed35f5d9b5badbdb2273be`.
- **Drums repriced:** [funding](https://stellar.expert/explorer/testnet/tx/20c434f00f723e543e480efb5f30a27d12ab788aa769f11efeeb7ffc2292d5f2), [activation](https://stellar.expert/explorer/testnet/tx/f0110d8b76c66617e85b768447d92897969097c15101decd3f5c5f93a01e8494), [checkout](https://stellar.expert/explorer/testnet/tx/d0caaface5147b0a610be41db817e633e4a0243d887f5c1dfdceee5feeed692a); WAV SHA-256 `b7251ed9031864273d9a95f96480eace2c084f64b8dd9ec5e43ead5b2660efc5`.
- **Bass gain changes declined:** [funding](https://stellar.expert/explorer/testnet/tx/8335dff1f07de2b1544aacf3570d05e70634216c1d3acf4da2cbfdf80efdc858), [activation](https://stellar.expert/explorer/testnet/tx/30f2d740b7f30126ee75c04b38e1246b13b8ec2a62f076267147798fc3588f38), [checkout](https://stellar.expert/explorer/testnet/tx/f3248bea816d237e230cee7557bdba08596bb94c415746447f8bbfa2c0f870c2); WAV SHA-256 `6705f55ce73c88be0287af8b2f797d4dbf0cebb72a8f6bbf1950423e95cb40db`.

These live transactions are separate from bundled historical replay evidence. The rehearsal also recorded recovery, role switching, a declined permission change, and disposable-database retention behavior. Its old harness and `/playground/` routes are absent from the current source tree, so those flows cannot be reproduced using this record.

## Current rehearsal

Follow the current Marketplace [PowerShell quickstart](../../specs/marketplace-platform/quickstart.md). Check the current deployment and network details in [deployment operations](../operations/deployment.md) and [network evidence](../release/network.md). The historical timings and routes above must not be used as current product status.
