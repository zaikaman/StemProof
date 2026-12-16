grant usage on schema public to stemproof_signer;
grant select(id,space,trust_revision) on public.campaigns to stemproof_signer;
grant select(project,actor,brief) on public.campaign_confirmations to stemproof_signer;
grant select(space,principal,project,role,part) on public.members to stemproof_signer;
grant select(id,subject,expires) on public.identities to stemproof_signer;
grant select(id,project,actor,role,part,public_key,payout,revision,proven) on public.trust_bindings to stemproof_signer;
grant select(binding,statement,key_proof,payout_proof,sep53) on public.enrollment_proofs to stemproof_signer;
grant select(id,project,revision,issuer,bindings,first_ledger,last_ledger) on public.trust_policies to stemproof_signer;
grant select(policy,packet,revision) on public.trust_snapshots to stemproof_signer;
grant select(binding) on public.trust_revocations to stemproof_signer;

