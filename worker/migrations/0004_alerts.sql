-- Owner alerts sent to Telegram (docs: PLAN section 4): one row per kind and period, so an
-- attack makes one message per period, not one per request. `period` is a UTC day
-- (`2026-12-08`), month (`2026-12`) or hour (`2026-12-08T14`). The row goes in first; the
-- message is sent only if it was new, and a failed send is not retried.
CREATE TABLE alerts (
  kind    TEXT NOT NULL,
  period  TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (kind, period)
) STRICT;
