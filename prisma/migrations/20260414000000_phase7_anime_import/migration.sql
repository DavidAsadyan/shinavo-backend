-- Phase 7: Anime import — extend anime table + genres + anime_genres

-- Extend anime table
ALTER TABLE "anime"
  ADD COLUMN IF NOT EXISTS "title_romanji"  VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "note"           TEXT,
  ADD COLUMN IF NOT EXISTS "screenshots"    TEXT[]   NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "country"        VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "studio"         VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "director"       VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "author"         VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "source"         VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "episodes_count" SMALLINT,
  ADD COLUMN IF NOT EXISTS "duration_min"   SMALLINT,
  ADD COLUMN IF NOT EXISTS "rating_votes"   INTEGER  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "broadcast"      SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "air_day"        VARCHAR(16),
  ADD COLUMN IF NOT EXISTS "franchise_id"   INTEGER,
  ADD COLUMN IF NOT EXISTS "franchise_name" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "dubbing_info"   JSONB    NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "related_ids"    INTEGER[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "external_json_id" INTEGER;

-- Unique index for idempotency
CREATE UNIQUE INDEX IF NOT EXISTS "idx_anime_external_json_id"
  ON "anime" ("external_json_id")
  WHERE "external_json_id" IS NOT NULL;

-- Genres lookup table
CREATE TABLE IF NOT EXISTS "genres" (
  "id"    SERIAL PRIMARY KEY,
  "name"  VARCHAR(128) NOT NULL,
  "slug"  VARCHAR(128) NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "genres_name_key" UNIQUE ("name"),
  CONSTRAINT "genres_slug_key" UNIQUE ("slug")
);

-- Many-to-many join table
CREATE TABLE IF NOT EXISTS "anime_genres" (
  "anime_id" UUID    NOT NULL,
  "genre_id" INTEGER NOT NULL,
  CONSTRAINT "anime_genres_pkey" PRIMARY KEY ("anime_id", "genre_id"),
  CONSTRAINT "anime_genres_anime_id_fkey"
    FOREIGN KEY ("anime_id") REFERENCES "anime"("id") ON DELETE CASCADE,
  CONSTRAINT "anime_genres_genre_id_fkey"
    FOREIGN KEY ("genre_id") REFERENCES "genres"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_anime_genres_anime" ON "anime_genres" ("anime_id");
CREATE INDEX IF NOT EXISTS "idx_anime_genres_genre" ON "anime_genres" ("genre_id");
