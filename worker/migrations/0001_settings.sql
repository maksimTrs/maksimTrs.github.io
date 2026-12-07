-- Runtime settings: budget thresholds, limits, the chat_enabled kill switch.
-- No rows here on purpose: the repo is public, so the owner inserts the values with
-- `wrangler d1 execute`. A missing row means the chat stays closed (fail-closed).
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;
