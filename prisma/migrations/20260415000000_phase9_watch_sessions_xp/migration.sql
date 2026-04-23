-- Phase 9: Watch Sessions + XP + Stats

-- ── watch_sessions ────────────────────────────────────────────────────────────
CREATE TABLE watch_sessions (
  id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  anime_id             UUID         NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  episode_id           UUID         NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  started_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  ended_at             TIMESTAMPTZ,
  duration_sec         INTEGER,
  max_position_sec     INTEGER      NOT NULL DEFAULT 0,
  watched_sec_estimate INTEGER      NOT NULL DEFAULT 0,
  heartbeat_count      SMALLINT     NOT NULL DEFAULT 0,
  pause_count          SMALLINT     NOT NULL DEFAULT 0,
  seek_count           SMALLINT     NOT NULL DEFAULT 0,
  seek_forward_sec     INTEGER      NOT NULL DEFAULT 0,
  seek_backward_sec    INTEGER      NOT NULL DEFAULT 0,
  tab_active_ratio     NUMERIC(3,2) NOT NULL DEFAULT 0,
  ended_normally       BOOLEAN      NOT NULL DEFAULT false,
  playback_rate        NUMERIC(3,2) NOT NULL DEFAULT 1.0,
  source_provider      VARCHAR(32),
  confidence_score     SMALLINT     NOT NULL DEFAULT 0,
  watch_status         VARCHAR(16)  NOT NULL DEFAULT 'in_progress',
  xp_given             SMALLINT     NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_ws_user_episode ON watch_sessions (user_id, episode_id, started_at DESC);
CREATE INDEX idx_ws_user_date    ON watch_sessions (user_id, started_at DESC);
CREATE INDEX idx_ws_status       ON watch_sessions (watch_status) WHERE watch_status = 'verified';

-- ── episode_watch_status ──────────────────────────────────────────────────────
CREATE TABLE episode_watch_status (
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  episode_id  UUID        NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  status      VARCHAR(16) NOT NULL,
  xp_given    SMALLINT    NOT NULL DEFAULT 0,
  session_id  UUID        REFERENCES watch_sessions(id),
  watched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, episode_id)
);

CREATE INDEX idx_ews_user       ON episode_watch_status (user_id, watched_at DESC);
CREATE INDEX idx_ews_user_anime ON episode_watch_status (user_id, episode_id);

-- ── user_stats_daily ──────────────────────────────────────────────────────────
CREATE TABLE user_stats_daily (
  user_id           UUID     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date              DATE     NOT NULL,
  episodes_verified SMALLINT NOT NULL DEFAULT 0,
  episodes_manual   SMALLINT NOT NULL DEFAULT 0,
  minutes_verified  INTEGER  NOT NULL DEFAULT 0,
  minutes_manual    INTEGER  NOT NULL DEFAULT 0,
  xp_earned         SMALLINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date)
);

CREATE INDEX idx_usd_user_date ON user_stats_daily (user_id, date DESC);

-- ── xp_logs ───────────────────────────────────────────────────────────────────
CREATE TABLE xp_logs (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount     SMALLINT    NOT NULL,
  reason     VARCHAR(64) NOT NULL,
  ref_id     UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_xp_user_date ON xp_logs (user_id, created_at DESC);

-- ── user_levels ───────────────────────────────────────────────────────────────
CREATE TABLE user_levels (
  user_id    UUID     PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_xp   INTEGER  NOT NULL DEFAULT 0,
  level      SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
