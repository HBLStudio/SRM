ALTER TABLE shipments ADD COLUMN shipped_sku text;
CREATE FUNCTION capture_shipped_sku() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 SELECT execution->>'sku' INTO NEW.shipped_sku FROM orders WHERE id=NEW.order_id;
 RETURN NEW;
END;
$$;
CREATE TRIGGER capture_shipped_sku BEFORE INSERT ON shipments FOR EACH ROW EXECUTE FUNCTION capture_shipped_sku();
CREATE TABLE goods_records (
 id text PRIMARY KEY, shipment_id text NOT NULL REFERENCES shipments(id),
 actor_id text NOT NULL REFERENCES app_users(id), kind text NOT NULL CHECK(kind IN ('receipt','return')),
 quantity numeric(20,4) NOT NULL CHECK(quantity>=0), defective numeric(20,4) NOT NULL DEFAULT 0 CHECK(defective>=0),
 reason text NOT NULL, tracking text NOT NULL DEFAULT '', recorded_at timestamptz NOT NULL DEFAULT now(),
 request_key text NOT NULL, CHECK(quantity+defective>0), UNIQUE(shipment_id,request_key)
);
CREATE INDEX goods_records_by_date ON goods_records(recorded_at DESC);
