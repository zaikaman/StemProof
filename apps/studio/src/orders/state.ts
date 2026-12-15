const allowed = {
  draft:['collecting'],
  collecting:['draft','approval'],
  approval:['awaiting_wallet','reconciling'],
  awaiting_wallet:['approval','signed_unsent','reconciling'],
  signed_unsent:['registered','reconciling'],
  registered:['pending','reconciling'],
  pending:['paid','reconciling'],
  reconciling:['registered','signed_unsent','approval','failed','paid'],
  failed:['approval','reconciling'],
  paid:['ready'],
  ready:[],
} as const

export type Status = keyof typeof allowed
export function transition(from:Status,to:Status):Status {
  const next:readonly Status[] = allowed[from]
  if (from !== to && !next.includes(to)) throw Error('Invalid payment transition')
  return to
}
