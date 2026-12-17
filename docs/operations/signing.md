# Musician signing and recovery

## Decision and device coverage

Keep the v1 Ed25519 key file as the portable credential. A WebAuthn assertion covers an authenticator challenge and origin. It cannot replace a v1 Ed25519 signature over an order digest. A passkey PRF could protect a local wrapping key on compatible authenticators, but would still require an independent encrypted backup for lost devices and offline file launches. No PRF enrollment, credential sync or passkey recovery is assumed here.

| Environment | Signing | Payout |
|---|---|---|
| Chromium at 375 px, local site build | Exercise creation, reopening, quote and separate final signature with Web Crypto | Manual public details and independent review |
| HTTPS with Web Crypto Ed25519 and Varial | Same file and separate enrollment action | Check pinned testnet, account activation and wallet message proof |
| Physical iOS or Android | Unverified. Check Ed25519 and download/reopen first | Use a supported wallet browser or move the encrypted backup privately to a compatible device |
| Missing Web Crypto or lost file | Stop. Recover the original backup on a supported device | Account recovery cannot restore signing authority |

Store the passphrase separately. The file uses PBKDF2-HMAC-SHA256 with 600,000 iterations, a fresh salt and AES-256-GCM with role and public key authenticated. Reopening checks the key pair and imports a non-exportable private key. A musician unlock lasts at most five minutes and signs once. Lock or page exit discards pending results. A compromised browser can still misuse unlocked keys. Use a private browser profile and trusted build.

Restore the same Stellar wallet to sign back in. If the wallet is permanently lost, a workspace administrator must invite a new wallet where possible. That creates a different account. Recover earlier transfers with their separate OpenPGP backup. Report loss to the independent reviewer, revoke the old binding, then prove the new key and payout with Replace. Request fresh quotes and offers. Historical signatures remain independently checkable against dated policy. Never publish the encrypted backup, wallet secret or passphrase.

Manual payout details establish format only. Wallet enrollment signs a scoped challenge and requires separate reviewer approval. It authorizes no payment or music use. The testnet account check reveals the public address to the configured RPC. Test XLM has no cash value.
