-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateEnum
CREATE TYPE "IngestionStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "IngestionTrigger" AS ENUM ('STARTUP', 'SCHEDULE', 'MANUAL', 'CLI');

-- CreateTable
CREATE TABLE "makes" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "vehicle_types_synced_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "makes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_types" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "vehicle_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "make_vehicle_types" (
    "make_id" INTEGER NOT NULL,
    "vehicle_type_id" INTEGER NOT NULL,

    CONSTRAINT "make_vehicle_types_pkey" PRIMARY KEY ("make_id","vehicle_type_id")
);

-- CreateTable
CREATE TABLE "ingestion_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "status" "IngestionStatus" NOT NULL,
    "trigger" "IngestionTrigger" NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "makes_total" INTEGER,
    "makes_succeeded" INTEGER,
    "makes_failed" INTEGER,
    "failed_make_ids" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "error_message" TEXT,

    CONSTRAINT "ingestion_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "makes_name_trgm_idx" ON "makes" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "make_vehicle_types_vehicle_type_id_idx" ON "make_vehicle_types"("vehicle_type_id");

-- CreateIndex
CREATE INDEX "ingestion_runs_started_at_idx" ON "ingestion_runs"("started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_runs_single_running" ON "ingestion_runs"("status") WHERE (status = 'RUNNING');

-- AddForeignKey
ALTER TABLE "make_vehicle_types" ADD CONSTRAINT "make_vehicle_types_make_id_fkey" FOREIGN KEY ("make_id") REFERENCES "makes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "make_vehicle_types" ADD CONSTRAINT "make_vehicle_types_vehicle_type_id_fkey" FOREIGN KEY ("vehicle_type_id") REFERENCES "vehicle_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

