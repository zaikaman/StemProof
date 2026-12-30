# Full Orbit rehearsal

From the project root run `pnpm demo` or `node demo.mjs` with Node.js 22.18+. Keep a desktop Chromium window and the download folder available. The local server needs no account or secrets.

1. Play the two masters. Switch mid-song and open Master A’s receipt. The three musicians received 2, 3 and 4 Testnet XLM in one checkout.
2. Select **Check both licenses**. Master A passes for Northstar Spring. Master B reports `CAMPAIGN_MISMATCH`.
3. Select **Try another campaign**, then **Northstar Winter**. Master B now passes. Both payments still pass. Download the matching PDF or the JSON report.
4. Change one sample in B. Audio fails while settlement still passes. Restore the sample.
5. Use **Review offline** to download both WAVs, the review kit, the two briefs (switch campaigns to get each) and the offline verifier. Disconnect, open the downloaded HTML in Chromium and load the WAVs, kit and one brief together. Replace just the brief to repeat the decision.

## Private campaign

In the downloaded verifier, open **Check private campaign compliance**. Supply the [Spring receipt](../../fixtures/orbit/compliance/spring.stpf) and the [Winter commitment](../../fixtures/orbit/compliance/winter.txt). Expect `ZK_INPUT_MISMATCH`. Switch to the [Spring commitment](../../fixtures/orbit/compliance/spring.txt) for `ZK_PROOF_MATCH`. Export the compliance PDF. A real client must supply the expected commitment independently.

## Evidence to keep

Save the client brief, review kit, WAV and matching report. The kit is supplied for the rehearsal. Obtain independent trust inputs in a real review. The player replays two certified public Testnet purchases. The private proofs come from two separate Testnet purchases. No checkout happens during replay.

[CLI payout trace](../release/spring-trace.md) · [Testnet links](../release/transactions.md) · [Preflight](../release/checklist.md)
