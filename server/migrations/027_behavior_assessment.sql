CREATE TABLE behavior_activity_progress (
 user_id text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
 recorded_through timestamptz NOT NULL
);

CREATE TABLE behavior_activity_daily (
 user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 activity_date date NOT NULL,
 active_seconds integer NOT NULL DEFAULT 0 CHECK(active_seconds>=0),
 PRIMARY KEY(user_id,activity_date)
);

INSERT INTO app_metadata(key,value)
VALUES('behavior_assessment_tracking_started_at',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 ON CONFLICT(key) DO NOTHING;

CREATE INDEX audit_logs_behavior_period_idx ON audit_logs(actor_id,created_at)
 WHERE actor_id IS NOT NULL;
