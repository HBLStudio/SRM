ALTER TABLE audit_logs ADD COLUMN request_id text;
CREATE INDEX audit_request_id_idx ON audit_logs(request_id) WHERE request_id IS NOT NULL;
