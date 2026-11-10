CREATE TABLE IF NOT EXISTS submissions (
  submission_id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  email_status TEXT NOT NULL CHECK (email_status IN ('pending', 'accepted', 'unknown')),
  issue_status TEXT NOT NULL CHECK (issue_status IN ('not_started', 'pending', 'created', 'unknown')),
  issue_number INTEGER
);
CREATE INDEX IF NOT EXISTS submissions_expiry ON submissions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(expires_at);
