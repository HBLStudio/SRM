ALTER TABLE app_users ADD COLUMN is_follower boolean NOT NULL DEFAULT false;
ALTER TABLE app_users DROP CONSTRAINT app_users_role_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_role_check CHECK(role IN ('superadmin','admin','buyer','follower','unassigned','supplier'));
ALTER TABLE app_users DROP CONSTRAINT app_users_buyer_flag_check;
ALTER TABLE app_users ADD CONSTRAINT app_users_buyer_flag_check CHECK (
 (role='buyer' AND is_buyer) OR role IN ('superadmin','admin') OR
 (role IN ('follower','unassigned','supplier') AND NOT is_buyer)
);
ALTER TABLE app_users ADD CONSTRAINT app_users_follower_flag_check CHECK (
 (role='follower' AND is_follower) OR role IN ('buyer','superadmin','admin') OR
 (role IN ('unassigned','supplier') AND NOT is_follower)
);
CREATE INDEX orders_aibj_follower_idx ON orders ((source_snapshot->>'跟单员飞书统一身份')) WHERE order_source='aibj';
