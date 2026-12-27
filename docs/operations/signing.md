# Musician signing and recovery

## Wallet signing

Signing, approvals and payments use a Stellar Testnet wallet. The client offers a browser-local 1-Click Testnet Session Wallet and external wallets through Stellar Wallets Kit: Varial/Freighter, xBull, LOBSTR, Hana and Albedo. The session wallet generates a non-extractable Ed25519 key in IndexedDB, funds the account through Friendbot when online, and signs both Stellar transactions and Stellar signed messages. External wallets must support message signing for approval actions; Albedo supports transactions but not message signing.

Wallet message approvals use UTF-8 text consisting of `StemProof: `, the action, a line feed and the lowercase 64-character hex digest of the reviewed input. Actions are `publish stem`, `sign edition`, `sign permission` and `manage listing`. The digest commits to the full terms. Check the details in Studio before approving. The [workspace challenge](../../apps/workspace-service/src/authNonce.ts) starts with `StemProof: authorize v2`. Check the origin, network and epoch, wallet, action, resource, payload, nonce ID, nonce and expiry. Sign the exact challenge text with its line breaks preserved. Wallet proofs establish control of the account only. Verify recording ownership and client intent separately.

| Environment | Signing | Payout |
|---|---|---|
| Chromium at 375 px, local site build | Test the session wallet and external wallet message signing with Web Crypto or the extension | Check pinned Testnet, account activation and balance |
| Browser-local session wallet | Non-extractable key in IndexedDB for that browser profile. Publish, buy and sign editions | Friendbot funding or Testnet transfer. Keep the profile for recovery |
| HTTPS with an external wallet | Same message approvals and transaction signing | Check pinned Testnet, account activation and wallet message proof |
| Physical iOS or Android | Unverified. Check wallet compatibility and download/reopen first | Use a supported wallet browser or move encrypted purchase backups privately |
| Lost session wallet or missing Web Crypto | Stop. Use a fresh wallet and obtain fresh grants or approvals | A purchase backup cannot restore the wallet key |

## Offline recognition and replacement

A musician's signing key must match the payout wallet for offline `WALLET_VERIFIED` recognition unless an independently reviewed policy roster names that key and payout. A producer signs editions with the paying wallet for the same reason. Wallet control does not establish copyright ownership.

If a wallet is permanently lost, publish a fresh listing under a new wallet and obtain fresh grants and approvals. Historical signatures remain independently checkable against their dated policy. A lost buyer wallet cannot restore original access or sign a new edition; keep the encrypted purchase backup and wallet recovery separately. Wallet sync stores its account key server-side, so restoring sync still requires the same wallet. Never publish wallet secrets, encrypted backups or passphrases.

## Purchase backups

Purchase recovery exports an encrypted `.sporder`/`.stemproof` envelope bound to the paying wallet. It uses PBKDF2-HMAC-SHA256 with 310,000 iterations, a fresh salt and AES-256-GCM, and requires a passphrase of at least 8 characters. The file can include private terms, arrangement, brief, verification settings and archived evidence, but no wallet key or original recordings. Restoring requires the paying wallet and available originals. Never publish the backup or passphrase. Test XLM has no cash value.
