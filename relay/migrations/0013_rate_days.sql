-- The counters of src/limits.ts: one row per key and UTC day (`win` is now the day), holding the day's count (`n`) and the count
-- (`k`) of the minute it was last counted in (`minute`). Both limits cost one row write, and a request over either writes nothing.
-- An address is kept only as a keyed hash that changes every day. The rows from before this held the address itself: they go now.
DELETE FROM rate;
ALTER TABLE rate ADD COLUMN minute INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rate ADD COLUMN k INTEGER NOT NULL DEFAULT 0;
-- Split into cards counts an address there too now; what is left of its own table is everyone's total for the day.
DELETE FROM capture_use WHERE key <> 'all';
