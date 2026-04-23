-- CreateTable
CREATE TABLE "provider_cache" (
    "provider_id" VARCHAR(64) NOT NULL,
    "cache_key" VARCHAR(512) NOT NULL,
    "data" JSONB NOT NULL,
    "cached_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "provider_cache_pkey" PRIMARY KEY ("provider_id","cache_key")
);

-- CreateIndex
CREATE INDEX "idx_provider_cache_expires" ON "provider_cache"("expires_at");
