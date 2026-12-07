-- Rate-limit counters: one row per key and fixed window, e.g. `session:<sid>:<hour>`.
-- Visitor keys are HMAC hashes of IP (/64 for IPv6) + user agent, never the raw values.
-- `expires_at` (ms since epoch) is when the window ends; the cron job (stage 3.6) deletes
-- expired rows.
CREATE TABLE counters (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

-- Spend per period, in nano-dollars (integers: no rounding drift). `reserved` holds the
-- worst case of the calls in flight; a call books its actual cost and drops its reserve.
CREATE TABLE budget (
  period        TEXT PRIMARY KEY, -- `day:YYYY-MM-DD` or `month:YYYY-MM`, UTC
  spent_nusd    INTEGER NOT NULL DEFAULT 0,
  reserved_nusd INTEGER NOT NULL DEFAULT 0
) STRICT;
