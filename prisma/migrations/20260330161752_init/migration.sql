-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('user', 'moderator', 'admin');

-- CreateEnum
CREATE TYPE "DeviceType" AS ENUM ('web', 'ios', 'android', 'tv');

-- CreateEnum
CREATE TYPE "AnimeType" AS ENUM ('tv', 'movie', 'ova', 'ona', 'special');

-- CreateEnum
CREATE TYPE "AnimeStatus" AS ENUM ('ongoing', 'released', 'announced');

-- CreateEnum
CREATE TYPE "AnimeSeason" AS ENUM ('winter', 'spring', 'summer', 'fall');

-- CreateEnum
CREATE TYPE "ReleaseQuality" AS ENUM ('480p', '720p', '1080p', '4k');

-- CreateEnum
CREATE TYPE "MediaSource" AS ENUM ('dedicated', 's3', 'external');

-- CreateEnum
CREATE TYPE "ListStatus" AS ENUM ('watching', 'planned', 'completed', 'dropped', 'on_hold');

-- CreateEnum
CREATE TYPE "CommentTargetType" AS ENUM ('anime', 'episode', 'profile');

-- CreateEnum
CREATE TYPE "RoomStatus" AS ENUM ('waiting', 'playing', 'paused', 'ended');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('host', 'co_host', 'viewer');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('text', 'image', 'system');

-- CreateEnum
CREATE TYPE "SignalType" AS ENUM ('watch', 'complete', 'rate', 'list_add', 'search');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(255) NOT NULL,
    "username" VARCHAR(32) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'user',
    "is_banned" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "refresh_token_hash" VARCHAR(255) NOT NULL,
    "device_id" UUID NOT NULL,
    "ip_address" VARCHAR(45) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "device_name" VARCHAR(128) NOT NULL,
    "device_type" "DeviceType" NOT NULL,
    "fingerprint" VARCHAR(255) NOT NULL,
    "last_active_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profiles" (
    "user_id" UUID NOT NULL,
    "display_name" VARCHAR(64),
    "avatar_url" VARCHAR(512),
    "bio" VARCHAR(500),
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "preferred_genres" SMALLINT[] DEFAULT ARRAY[]::SMALLINT[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "anime" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title_ru" VARCHAR(255) NOT NULL,
    "title_en" VARCHAR(255),
    "title_original" VARCHAR(255),
    "slug" VARCHAR(255) NOT NULL,
    "type" "AnimeType" NOT NULL,
    "status" "AnimeStatus" NOT NULL,
    "genres" SMALLINT[] DEFAULT ARRAY[]::SMALLINT[],
    "year" SMALLINT,
    "season" "AnimeSeason",
    "description" TEXT,
    "poster_url" VARCHAR(512),
    "rating_score" DECIMAL(3,2) DEFAULT 0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "external_ids" JSONB DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "anime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "releases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "anime_id" UUID NOT NULL,
    "provider_id" VARCHAR(64) NOT NULL,
    "quality" "ReleaseQuality" NOT NULL,
    "audio_lang" VARCHAR(8) NOT NULL,
    "subtitle_lang" VARCHAR(8),
    "team_name" VARCHAR(128),
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "episodes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "release_id" UUID NOT NULL,
    "number" SMALLINT NOT NULL,
    "title" VARCHAR(255),
    "duration_sec" INTEGER,
    "media_source" "MediaSource" NOT NULL,
    "media_path" VARCHAR(1024) NOT NULL,
    "thumbnail_url" VARCHAR(512),
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "episodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "watch_progress" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "position_sec" INTEGER NOT NULL DEFAULT 0,
    "duration_sec" INTEGER NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "watch_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_lists" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "anime_id" UUID NOT NULL,
    "status" "ListStatus" NOT NULL,
    "score" SMALLINT,
    "episodes_watched" SMALLINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "user_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "target_type" "CommentTargetType" NOT NULL,
    "target_id" UUID NOT NULL,
    "parent_id" UUID,
    "body" TEXT NOT NULL,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "watch_party_rooms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "host_id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "title" VARCHAR(128) NOT NULL,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "invite_code" VARCHAR(16),
    "max_members" SMALLINT NOT NULL DEFAULT 20,
    "status" "RoomStatus" NOT NULL DEFAULT 'waiting',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ,

    CONSTRAINT "watch_party_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_members" (
    "room_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "MemberRole" NOT NULL DEFAULT 'viewer',
    "joined_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMPTZ,

    CONSTRAINT "room_members_pkey" PRIMARY KEY ("room_id","user_id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "participant_1" UUID NOT NULL,
    "participant_2" UUID NOT NULL,
    "last_message_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "type" "MessageType" NOT NULL DEFAULT 'text',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_status" (
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "delivered_at" TIMESTAMPTZ,
    "read_at" TIMESTAMPTZ,

    CONSTRAINT "message_status_pkey" PRIMARY KEY ("message_id","user_id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "moderator_id" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moderation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendation_signals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "signal_type" "SignalType" NOT NULL,
    "anime_id" UUID NOT NULL,
    "value" DECIMAL(5,2) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anime_similarity" (
    "anime_id_1" UUID NOT NULL,
    "anime_id_2" UUID NOT NULL,
    "score" DECIMAL(5,4) NOT NULL,

    CONSTRAINT "anime_similarity_pkey" PRIMARY KEY ("anime_id_1","anime_id_2")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE INDEX "idx_users_email" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_users_username" ON "users"("username");

-- CreateIndex
CREATE INDEX "idx_sessions_user_id" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "idx_sessions_expires" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "idx_devices_user_id" ON "devices"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "idx_devices_fingerprint" ON "devices"("user_id", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "anime_slug_key" ON "anime"("slug");

-- CreateIndex
CREATE INDEX "idx_anime_slug" ON "anime"("slug");

-- CreateIndex
CREATE INDEX "idx_anime_status" ON "anime"("status");

-- CreateIndex
CREATE INDEX "idx_anime_genres" ON "anime" USING GIN ("genres");

-- CreateIndex
CREATE INDEX "idx_anime_external_ids" ON "anime" USING GIN ("external_ids");

-- CreateIndex
CREATE INDEX "idx_anime_year_season" ON "anime"("year", "season");

-- CreateIndex
CREATE INDEX "idx_releases_anime_id" ON "releases"("anime_id");

-- CreateIndex
CREATE UNIQUE INDEX "idx_releases_dedup" ON "releases"("anime_id", "provider_id", "quality", "audio_lang");

-- CreateIndex
CREATE INDEX "idx_episodes_release_id" ON "episodes"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "idx_episodes_release_number" ON "episodes"("release_id", "number");

-- CreateIndex
CREATE INDEX "idx_progress_user_updated" ON "watch_progress"("user_id", "updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "idx_progress_user_episode" ON "watch_progress"("user_id", "episode_id");

-- CreateIndex
CREATE INDEX "idx_user_lists_user_status" ON "user_lists"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "idx_user_lists_user_anime" ON "user_lists"("user_id", "anime_id");

-- CreateIndex
CREATE INDEX "idx_comments_target" ON "comments"("target_type", "target_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_comments_user" ON "comments"("user_id");

-- CreateIndex
CREATE INDEX "idx_comments_parent" ON "comments"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "watch_party_rooms_invite_code_key" ON "watch_party_rooms"("invite_code");

-- CreateIndex
CREATE INDEX "idx_wp_rooms_public" ON "watch_party_rooms"("is_public", "status");

-- CreateIndex
CREATE INDEX "idx_wp_rooms_host" ON "watch_party_rooms"("host_id");

-- CreateIndex
CREATE INDEX "idx_room_members_user" ON "room_members"("user_id");

-- CreateIndex
CREATE INDEX "idx_conversations_p1" ON "conversations"("participant_1", "last_message_at" DESC);

-- CreateIndex
CREATE INDEX "idx_conversations_p2" ON "conversations"("participant_2", "last_message_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "idx_conversations_pair" ON "conversations"("participant_1", "participant_2");

-- CreateIndex
CREATE INDEX "idx_messages_conversation" ON "messages"("conversation_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_notifications_user" ON "notifications"("user_id", "is_read", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_modlogs_target" ON "moderation_logs"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "idx_modlogs_moderator" ON "moderation_logs"("moderator_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_recsignals_user" ON "recommendation_signals"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_recsignals_anime" ON "recommendation_signals"("anime_id");

-- CreateIndex
CREATE INDEX "idx_anime_sim_1" ON "anime_similarity"("anime_id_1", "score" DESC);

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "releases" ADD CONSTRAINT "releases_anime_id_fkey" FOREIGN KEY ("anime_id") REFERENCES "anime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch_progress" ADD CONSTRAINT "watch_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch_progress" ADD CONSTRAINT "watch_progress_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_lists" ADD CONSTRAINT "user_lists_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_lists" ADD CONSTRAINT "user_lists_anime_id_fkey" FOREIGN KEY ("anime_id") REFERENCES "anime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch_party_rooms" ADD CONSTRAINT "watch_party_rooms_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch_party_rooms" ADD CONSTRAINT "watch_party_rooms_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "episodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "watch_party_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_1_fkey" FOREIGN KEY ("participant_1") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_2_fkey" FOREIGN KEY ("participant_2") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_status" ADD CONSTRAINT "message_status_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_status" ADD CONSTRAINT "message_status_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_logs" ADD CONSTRAINT "moderation_logs_moderator_id_fkey" FOREIGN KEY ("moderator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendation_signals" ADD CONSTRAINT "recommendation_signals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendation_signals" ADD CONSTRAINT "recommendation_signals_anime_id_fkey" FOREIGN KEY ("anime_id") REFERENCES "anime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anime_similarity" ADD CONSTRAINT "anime_similarity_anime_id_1_fkey" FOREIGN KEY ("anime_id_1") REFERENCES "anime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anime_similarity" ADD CONSTRAINT "anime_similarity_anime_id_2_fkey" FOREIGN KEY ("anime_id_2") REFERENCES "anime"("id") ON DELETE CASCADE ON UPDATE CASCADE;
