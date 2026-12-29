import spring from '../../../../fixtures/orbit/receipts/a/order.json'

export const chapters = [
  'Intro',
  'Stems',
  'Musicians',
  'Payment',
  'Recut',
  'Proof',
  'Delivery',
  'Campaigns',
  'Report',
  'Finale',
]
export const lastChapter = chapters.length - 1
export const instruments = ['Drums', 'Bass', 'Keys']

// Use the same Testnet order as the guided comparison, in recording order.
export const payouts = spring.purchase.items.map(item => Number(item.price) / 10_000_000)
export const total = payouts.reduce((sum, price) => sum + price, 0)

export const studioCopy = {
  match: 'Start with drums, bass and keys. Search by tempo, key and edit rights. If a stem blocks your cut, swap it with Find compatible.',
  score: 'Snap the drums to the reveal, loop the bass and lower the keys under the voiceover. Save a version before you try another take.',
  publish: ' with your price and permitted edits. If Northstar needs a shorter cut, sign a private offer just for this campaign.',
  payment: `One Stellar testnet transaction paid ${payouts[0]} XLM for drums, ${payouts[1]} for bass and ${payouts[2]} for keys. If one transfer fails, all three roll back. Test XLM has no cash value.`,
  recut: 'Northstar needs a six-second bumper, too. Hear the shorter cut. When every license permits the edits, you can sign it without paying twice.',
  verify: 'The private WAV carries the stems, signed terms and receipt. An editor can rebuild the mix sample by sample and check every payout offline.',
  review: 'Send Northstar a private link. The team can compare versions, leave timed comments and approve a cut without an account or wallet. Approval is separate from licensing.',
  production: 'The private WAV carries the original stems, agreements and payment evidence. Send it only to a named recipient when every grant permits source sharing.',
  listening: 'The listening WAV contains only the stereo mix. For offline checks, an authorized reviewer also needs its matching private .stpf backup.',
  compare: 'Winter uses the same 15 seconds as Spring. Northstar paid for both. Switch the client brief to see which master matches.',
  report: 'Check both WAVs against the client’s brief and independent trust files. Keep the results with the master as JSON or a private PDF.',
}

export function campaignResult(brief: string) {
  return `Master ${brief} matches Campaign ${brief} · Northstar ${brief === 'A' ? 'Spring' : 'Winter'}.`
}
