-- Cover time-bounded growth dashboard scans of analytics_events.
--
-- DO NOT APPLY from a laptop or this change set. Production Postgres is
-- reachable only from the VPS. A human should run EXPLAIN on the dashboard
-- queries first, then apply this file there.
--
-- CREATE INDEX locks writes for the duration of the build. On a large table,
-- prefer CREATE INDEX CONCURRENTLY outside a transaction.

CREATE INDEX IF NOT EXISTS analytics_events_server_ts_idx
  ON analytics_events (server_ts);
