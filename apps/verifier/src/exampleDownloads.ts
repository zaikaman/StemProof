export const downloads = {
  Masters: [
    ['Master A', 'masters/a.wav'],
    ['Master B', 'masters/b.wav'],
  ],
  Briefs: [
    ['Brief A', 'briefs/a.json'],
    ['Brief B', 'briefs/b.json'],
  ],
  'Review files': [
    ['Sample policy', 'trust/policy.json'],
    ['Sample validators', 'trust/validators.toml'],
  ],
  'Separate proofs': [
    ['Proof A', 'receipts/a/proof.json'],
    ['Proof B', 'receipts/b/proof.json'],
  ],
  'Other versions': [
    ['Six-second recut', 'masters/recut.wav'],
    ['Listening WAV', 'masters/stripped.wav'],
    ['Backup', 'masters/a.stpf'],
  ],
} as const

