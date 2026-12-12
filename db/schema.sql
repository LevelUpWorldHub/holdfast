-- Holdfast audit + command schema (PostgreSQL / Supabase; Drizzle-compatible plain DDL)
CREATE TABLE IF NOT EXISTS audit_receipts (
  seq           BIGSERIAL PRIMARY KEY,
  ts            DOUBLE PRECISION NOT NULL,
  event         TEXT NOT NULL,
  actor         TEXT NOT NULL,
  tag           TEXT,
  payload       JSONB NOT NULL,
  content_hash  CHAR(64) NOT NULL UNIQUE,   -- content-hash dedup
  prev_hash     CHAR(64) NOT NULL,
  entry_hash    CHAR(64) NOT NULL UNIQUE    -- sha256(prev_hash|content_hash|ts|seq)
);

CREATE OR REPLACE FUNCTION audit_receipts_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_receipts is append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_no_update ON audit_receipts;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_receipts
  FOR EACH ROW EXECUTE FUNCTION audit_receipts_append_only();
DROP TRIGGER IF EXISTS audit_no_delete ON audit_receipts;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_receipts
  FOR EACH ROW EXECUTE FUNCTION audit_receipts_append_only();
DROP TRIGGER IF EXISTS audit_no_truncate ON audit_receipts;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION audit_receipts_append_only();

CREATE TABLE IF NOT EXISTS command_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  preview_id      TEXT NOT NULL,
  result          JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
