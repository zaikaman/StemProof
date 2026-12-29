export const downloads = {
  'Private licensed WAVs': [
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
  'Private campaign proofs': [
    ['Spring PLONK receipt', 'compliance/spring.stpf'],
    ['Spring brief commitment', 'compliance/spring.txt'],
    ['Winter PLONK receipt', 'compliance/winter.stpf'],
    ['Winter brief commitment', 'compliance/winter.txt'],
  ],
  'Other versions': [
    ['Private licensed WAV · 6s recut', 'masters/recut.wav'],
    ['Listening WAV', 'masters/stripped.wav'],
    ['Private evidence backup', 'masters/a.stpf'],
  ],
} as const

