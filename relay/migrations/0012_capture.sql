-- Split into cards (docs/dev/assisted-parsing.md): what was used each UTC day. `key` is 'all' (neurons, everyone) or a
-- keyed hash of the address (requests); never the address itself, and nothing of what was written. Cleared the day after.
CREATE TABLE capture_use (
  day INTEGER NOT NULL,
  key TEXT NOT NULL,
  n REAL NOT NULL,
  PRIMARY KEY (day, key)
) WITHOUT ROWID;
