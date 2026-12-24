# Second-computer review

> Historical handoff protocol from the v1 release candidate. Its archive layout and review UI predate the current kit. Use the [offline verifier steps](../../specs/verify-music-licenses/quickstart.md#offline-historical-purchase-check) for the current local example.

Use a Windows x64 computer with a fresh Chromium or Edge profile and two WAV players. No editor key, wallet, account, developer tools or installation of StemProof is needed. Have each reviewer perform the review independently.

1. Transfer `StemProof-Review.zip`. Obtain `StemProof-Inputs.zip` and the two expected archive hashes through a separately trusted channel. Compare both SHA-256 values using `Get-FileHash .\StemProof-*.zip` before opening the archives.
2. Extract both archives into the same empty folder. The folder should contain `verifier.html`, `stemproof.exe`, `masters` and `trust`. Disconnect Wi-Fi and Ethernet before opening either tool. Stay offline until the results are saved.
3. Open `verifier.html` from disk. Choose **Open verifier**. Select `trust/a.json` for the brief, `trust/policy.json` for the policy and `trust/validators.toml` for the validators. Open `masters/a.wav`. Record the result and save JSON. Close the tab. Start again with the same inputs and only `masters/recut.wav`. Save its JSON separately.
4. Play each WAV to the end in two ordinary players, such as Windows Media Player and VLC. Record the duration, any playback issues, the two player versions, browser version, date and a reviewer code. No names or credentials are needed.
5. In PowerShell, from the extracted folder, run the commands below. The first saves the normalized findings and hashes for comparison. The second displays them. If local script execution is restricted, use the two direct commands below instead. Keep the saved files private.

~~~powershell
.\rehearse-phase6.ps1 | Set-Content -Encoding utf8 review.json
Get-Content review.json
~~~

The direct commands save full native reports. Check the exit code after each command.

~~~powershell
$inputs = @('--brief','trust/a.json','--policy','trust/policy.json','--validators','trust/validators.toml','--json')
.\stemproof.exe verify masters/a.wav @inputs | Set-Content -Encoding utf8 original.json
$LASTEXITCODE
.\stemproof.exe verify masters/recut.wav @inputs | Set-Content -Encoding utf8 recut.json
$LASTEXITCODE
~~~

After recording both results, compare the purchase reference, purchase date, edition and master digests, individual check statuses and sample hashes across reviewers. Keep discrepancies and failures in the record. The two testnet purchases used for development have controlled participants. These two files use one of those purchases and cleared synthesized audio. A signature identifies the signing key. It cannot establish copyright ownership.
