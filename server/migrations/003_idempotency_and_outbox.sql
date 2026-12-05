-- 003: Transport-level write idempotency store and transactional Outbox + dead-letter queue.
CREATE TABLE IF NOT EXISTS idempotency_keys (
 actor_id text NOT NULL,
 route text NOT NULL,
 request_key text NOT NULL,
 request_digest text NOT NULL,
 status_code integer NOT NULL DEFAULT 200,
 response_body jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (actor_id, route, request_key)
);
CREATE INDEX IF NOT EXISTS idempotency_keys_created_idx ON idempotency_keys(created_at);

CREATE TABLE IF NOT EXISTS outbox_tasks (
 id text PRIMARY KEY,
 topic text NOT NULL,
 dedupe_key text UNIQUE,
 payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'succeeded', 'dead_letter')),
 attempts integer NOT NULL DEFAULT 0,
 max_attempts integer NOT NULL DEFAULT 5,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_tasks_pending_idx ON outbox_tasks(status, next_attempt_at);
