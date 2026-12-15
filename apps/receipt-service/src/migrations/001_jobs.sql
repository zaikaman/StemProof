CREATE TABLE IF NOT EXISTS jobs (
  profile TEXT NOT NULL,
  txHash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending_rpc','waiting_archive','assembling','available','blocked')),
  created INTEGER NOT NULL,
  due INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  expires INTEGER,
  reason TEXT,
  ledger INTEGER,
  capture TEXT CHECK (length(CAST(capture AS BLOB)) <= 16777216),
  completed INTEGER,
  bundle TEXT CHECK (length(CAST(bundle AS BLOB)) <= 20971520),
  PRIMARY KEY (profile, txHash),
  CHECK ((lease IS NULL) = (expires IS NULL)),
  CHECK ((capture IS NULL) = (ledger IS NULL)),
  CHECK ((state = 'available') = (bundle IS NOT NULL)),
  CHECK ((state = 'available') = (completed IS NOT NULL)),
  CHECK (state IN ('pending_rpc','blocked') OR capture IS NOT NULL)
) STRICT;
CREATE INDEX IF NOT EXISTS due_jobs ON jobs(due, expires)
  WHERE state IN ('pending_rpc','waiting_archive','assembling');
CREATE INDEX IF NOT EXISTS retention ON jobs(completed) WHERE completed IS NOT NULL;
CREATE INDEX IF NOT EXISTS observation ON jobs(created) WHERE capture IS NULL;
PRAGMA user_version = 1;
