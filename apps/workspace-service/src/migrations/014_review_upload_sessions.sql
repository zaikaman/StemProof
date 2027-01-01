-- Additive columns enabling stateless, parallel, resumable client review uploads.
ALTER TABLE review_uploads
  ADD COLUMN IF NOT EXISTS upload_token_digest text,
  ADD COLUMN IF NOT EXISTS metadata_json jsonb,
  ADD COLUMN IF NOT EXISTS staged_files jsonb NOT NULL DEFAULT '{}'::jsonb;
