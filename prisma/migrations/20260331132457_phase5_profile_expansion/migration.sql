-- CreateEnum
CREATE TYPE "FriendshipStatus" AS ENUM ('pending', 'accepted', 'declined', 'blocked');

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "banner_url" VARCHAR(512),
ADD COLUMN     "total_watch_sec" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "user_contacts" (
    "user_id" UUID NOT NULL,
    "phone" VARCHAR(20),
    "telegram" VARCHAR(64),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_contacts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "friendships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "requester_id" UUID NOT NULL,
    "addressee_id" UUID NOT NULL,
    "status" "FriendshipStatus" NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "friendships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_contacts_phone_key" ON "user_contacts"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "user_contacts_telegram_key" ON "user_contacts"("telegram");

-- CreateIndex
CREATE INDEX "idx_friendships_requester" ON "friendships"("requester_id", "status");

-- CreateIndex
CREATE INDEX "idx_friendships_addressee" ON "friendships"("addressee_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "idx_friendships_unique_pair" ON "friendships"("requester_id", "addressee_id");

-- AddForeignKey
ALTER TABLE "user_contacts" ADD CONSTRAINT "user_contacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_addressee_id_fkey" FOREIGN KEY ("addressee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
