-- Each immutable listing keeps its own public evidence across key rotations.
ALTER TABLE catalog_stems ADD COLUMN IF NOT EXISTS pq_proof jsonb
  CHECK (pq_proof IS NULL OR (
    pq_key_id IS NOT NULL AND jsonb_typeof(pq_proof) = 'object'
    AND pq_proof ?& ARRAY['publicKey', 'walletPqBindingSig', 'pqSig']
    AND length(pq_proof->>'publicKey') = 2624
    AND length(pq_proof->>'walletPqBindingSig') = 128
    AND length(pq_proof->>'pqSig') = 4840
  ));
