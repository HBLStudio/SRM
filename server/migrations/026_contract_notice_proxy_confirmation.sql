ALTER TABLE contract_notices
 ADD COLUMN buyer_confirmed_at timestamptz,
 ADD COLUMN buyer_confirmed_by text REFERENCES app_users(id),
 ADD COLUMN confirmation_method text,
 ADD CONSTRAINT contract_notices_confirmation_method_check
  CHECK (confirmation_method IS NULL OR confirmation_method IN ('supplier','buyer_proxy'));

UPDATE contract_notices
 SET confirmation_method='supplier'
 WHERE confirmed_at IS NOT NULL;

UPDATE contract_notices
 SET buyer_confirmed_at=COALESCE(notified_at,confirmed_at),
     buyer_confirmed_by=COALESCE(notified_by,confirmed_by)
 WHERE notified_at IS NOT NULL OR confirmed_at IS NOT NULL;

CREATE TABLE contract_notice_evidence (
 id text PRIMARY KEY,
 notice_id text NOT NULL REFERENCES contract_notices(id) ON DELETE CASCADE,
 file_name text NOT NULL,
 content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
 byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
 content_digest text NOT NULL,
 storage_path text NOT NULL,
 uploaded_by text NOT NULL REFERENCES app_users(id),
 uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX contract_notice_evidence_notice_time
 ON contract_notice_evidence(notice_id, uploaded_at, id);
