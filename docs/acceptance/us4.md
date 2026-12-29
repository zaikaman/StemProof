# Offline recut acceptance

The [six-second Spring recut](../../fixtures/orbit/masters/recut.wav) uses the first 288,000 stereo frames of [Master A](../../fixtures/orbit/masters/a.wav). Its edition differs from the full-length master. Both use the same certified [purchase](../release/spring-trace.md). The musician grants explicitly permit trimming.

## Reproduce the local checks

Run the [offline delivery matrix](../guides/offline-rehearsal.md). Open the recut by itself and check the matching campaign before comparing the full master. The independent [delivery brief](../guides/commercial-editions.md) can require a particular approved duration.

```powershell
cargo test --locked -p stemproof-verification --test plonk --test recut
pnpm exec playwright test tests/e2e/recut.spec.ts tests/e2e/editions.spec.ts
```

A permitted cut must retain the payment and match the signed edit. An unauthorized trim requires changed permissions before delivery. Changing a sample without signing a new edition fails the audio check.
