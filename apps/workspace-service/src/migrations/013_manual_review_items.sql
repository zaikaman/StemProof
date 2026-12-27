-- Preserve exact catalog sources for manual review without issuing a payment challenge.
ALTER TABLE agent_procurements ADD COLUMN IF NOT EXISTS review_items jsonb;
