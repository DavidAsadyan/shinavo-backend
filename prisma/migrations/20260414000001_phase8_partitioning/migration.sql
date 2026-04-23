-- Phase 8: Hot table optimization
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. watch_progress indexes ────────────────────────────────────────────────

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wp_user_updated
  ON watch_progress (user_id, updated_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_wp_completed
  ON watch_progress (user_id, completed)
  WHERE completed = true;

-- ── 2. Partition recommendation_signals by month ─────────────────────────────

-- Rename existing table
ALTER TABLE recommendation_signals RENAME TO recommendation_signals_old;

-- Create partitioned table (UUIDv7 stored as TEXT for partition key compatibility)
CREATE TABLE recommendation_signals (
  id          TEXT         NOT NULL,
  user_id     UUID         NOT NULL,
  anime_id    UUID         NOT NULL,
  signal_type VARCHAR(32)  NOT NULL,
  value       NUMERIC(5,2) NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

-- Partitioned indexes (inherited by all partitions)
CREATE INDEX ON recommendation_signals (user_id, created_at DESC);
CREATE INDEX ON recommendation_signals (anime_id);
CREATE INDEX ON recommendation_signals (user_id, anime_id, signal_type);

-- Helper function to create monthly partitions
CREATE OR REPLACE FUNCTION create_signals_partition(p_year INT, p_month INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  tbl_name   TEXT;
  start_date DATE;
  end_date   DATE;
BEGIN
  tbl_name   := 'recommendation_signals_' || p_year || '_' || LPAD(p_month::TEXT, 2, '0');
  start_date := DATE(p_year || '-' || LPAD(p_month::TEXT, 2, '0') || '-01');
  end_date   := start_date + INTERVAL '1 month';

  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF recommendation_signals
     FOR VALUES FROM (%L) TO (%L)',
    tbl_name, start_date, end_date
  );
END;
$$;

-- Create partitions: 3 months back … 6 months forward from current month
DO $$
DECLARE
  d DATE;
BEGIN
  FOR i IN -3..6 LOOP
    d := DATE_TRUNC('month', CURRENT_DATE) + (i || ' months')::INTERVAL;
    PERFORM create_signals_partition(EXTRACT(YEAR FROM d)::INT, EXTRACT(MONTH FROM d)::INT);
  END LOOP;
END;
$$;

-- Copy existing data
INSERT INTO recommendation_signals (id, user_id, anime_id, signal_type, value, created_at)
SELECT id::TEXT, user_id, anime_id, signal_type::TEXT, value, created_at
FROM recommendation_signals_old;

DROP TABLE recommendation_signals_old;

-- ── 3. Partition messages by month ───────────────────────────────────────────

ALTER TABLE messages RENAME TO messages_old;

CREATE TABLE messages (
  id              UUID         NOT NULL DEFAULT gen_random_uuid(),
  conversation_id UUID         NOT NULL,
  sender_id       UUID         NOT NULL,
  body            TEXT         NOT NULL,
  type            VARCHAR(32)  NOT NULL DEFAULT 'text',
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX ON messages (conversation_id, created_at DESC);
CREATE INDEX ON messages (sender_id);

-- Helper function to create monthly message partitions
CREATE OR REPLACE FUNCTION create_messages_partition(p_year INT, p_month INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  tbl_name   TEXT;
  start_date DATE;
  end_date   DATE;
BEGIN
  tbl_name   := 'messages_' || p_year || '_' || LPAD(p_month::TEXT, 2, '0');
  start_date := DATE(p_year || '-' || LPAD(p_month::TEXT, 2, '0') || '-01');
  end_date   := start_date + INTERVAL '1 month';

  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF messages
     FOR VALUES FROM (%L) TO (%L)',
    tbl_name, start_date, end_date
  );
END;
$$;

-- Create partitions: 6 months back … 3 months forward
DO $$
DECLARE
  d DATE;
BEGIN
  FOR i IN -6..3 LOOP
    d := DATE_TRUNC('month', CURRENT_DATE) + (i || ' months')::INTERVAL;
    PERFORM create_messages_partition(EXTRACT(YEAR FROM d)::INT, EXTRACT(MONTH FROM d)::INT);
  END LOOP;
END;
$$;

-- Copy existing messages
INSERT INTO messages (id, conversation_id, sender_id, body, type, created_at)
SELECT id, conversation_id, sender_id, body, type::TEXT, created_at
FROM messages_old;

DROP TABLE messages_old;

-- Recreate message_status FK (references messages without partition key — use conversation_id as workaround)
-- Note: cross-partition FK not supported in PG; message_status references by message_id only (soft reference)

-- ── 4. Notifications: expires_at column + indexes ────────────────────────────

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE notifications SET expires_at =
  CASE
    WHEN is_read = true  THEN created_at + INTERVAL '30 days'
    WHEN is_read = false THEN created_at + INTERVAL '90 days'
  END;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notif_expires
  ON notifications (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notif_user_unread
  ON notifications (user_id, created_at DESC)
  WHERE is_read = false;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notif_user_all
  ON notifications (user_id, created_at DESC);
