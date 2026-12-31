# One Spring checkout, three payouts

Open [the Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/9de9342233ec9dc09a0a291bacc288a8e35094d9f189e512330a93a90a4f4a62) at ledger 6536660. The caller authorized one public `checkout_v4` invocation on [CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD). Compare its token balance changes against the signed [order](../../fixtures/orbit/receipts/a/order.json).

| Slot | Destination | Testnet XLM |
| --- | --- | ---: |
| Drums | `GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4` | 2 |
| Bass | `GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM` | 3 |
| Keys | `GDSCA46T5JPP5FFALEIUMDTSG4WCX7RH6U2YZ3JWGTQT3DL27VSTN6VB` | 4 |

The order totals 9 Testnet XLM. The network charged another 82,260 stroops. The project controls all demo wallets.

In the [player](https://stemproof.vercel.app/#listen), open **View receipt** on Master A and expand **Network and transaction details**. Check the ledger, transaction and checkout links against the order.

![Master A receipt with three matched transfers and expanded Stellar Testnet details](../demo/spring-receipt.png)

After a [source build](testing.md), verify the delivered file from the repository root.

```powershell
$trust = @('--policy','fixtures/orbit/trust/policy.json','--validators','fixtures/trust/validators.toml','--json')
./dist/stemproof.exe verify fixtures/orbit/masters/a.wav --brief fixtures/orbit/briefs/a.json @trust
./dist/stemproof.exe verify fixtures/orbit/masters/recut.wav --brief fixtures/orbit/briefs/a.json @trust
./dist/stemproof.exe verify fixtures/orbit/masters/b.wav --brief fixtures/orbit/briefs/a.json @trust
./dist/stemproof.exe verify fixtures/orbit/masters/b.wav --brief fixtures/orbit/briefs/b.json @trust
```

The Spring master and its six-second cut pass. The third command intentionally exits unsuccessfully with `CAMPAIGN_MISMATCH`. Its payment remains valid. Switching to the Winter brief makes B pass. The order, [certificate](../../fixtures/orbit/receipts/a/proof.json) and signed edit bind the decision to this recording. The PDF is a summary. Keep the original WAV and trusted inputs for re-verification.
