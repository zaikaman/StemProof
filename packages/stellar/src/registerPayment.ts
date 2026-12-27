/** Require acknowledgement for the exact unsigned envelope before opening the wallet. */
export async function registerPayment(epoch: string, txHash: string) {
  const response = await fetch('/v1/receipts/' + encodeURIComponent(epoch) + '/' + txHash, {
    method: 'PUT', cache: 'no-store', redirect: 'error',
  })
  const job = response.ok && await response.json()
  if (!job || job.profile !== epoch || job.txHash !== txHash || job.state !== 'pending_rpc')
    throw Error('Receipt registration was not confirmed. Nothing was sent. Check transaction ' + txHash + '.')
}
