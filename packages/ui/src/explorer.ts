export function testnetTxUrl(txHash: string): string {
  return 'https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(txHash.trim())
}

export function testnetAccountUrl(account: string): string {
  return 'https://stellar.expert/explorer/testnet/account/' + encodeURIComponent(account.trim())
}

export function testnetContractUrl(contractId: string): string {
  return 'https://lab.stellar.org/r/testnet/contract/' + encodeURIComponent(contractId.trim())
}

export function testnetAssetUrl(contractId: string): string {
  return 'https://stellar.expert/explorer/testnet/contract/' + encodeURIComponent(contractId.trim())
}
