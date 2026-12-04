-- v2: multi-flag challenges, deployments (single / lab), attackboxes, solvability checks (§8).
-- Order: new structures → data copy (idempotent block) → constraints → drop the v1 columns.

-- CreateEnum
CREATE TYPE "DeployKind" AS ENUM ('NONE', 'SINGLE', 'LAB');
CREATE TYPE "SecurityProfile" AS ENUM ('STRICT', 'MACHINE');
CREATE TYPE "AttackboxStatus" AS ENUM ('STARTING', 'RUNNING', 'STOPPING', 'STOPPED', 'FAILED');
CREATE TYPE "CheckStatus" AS ENUM ('RUNNING', 'PASSED', 'FAILED', 'ERROR');

-- New columns (Solve.challengeFlagId stays nullable until the data copy)
ALTER TABLE "Challenge"
ADD COLUMN "attackboxEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "deployKind" "DeployKind" NOT NULL DEFAULT 'NONE',
ADD COLUMN "deploySpec" JSONB,
ADD COLUMN "security" "SecurityProfile" NOT NULL DEFAULT 'STRICT',
ADD COLUMN "ttlSec" INTEGER;
ALTER TABLE "Submission" ADD COLUMN "challengeFlagId" UUID;
ALTER TABLE "Solve" ADD COLUMN "challengeFlagId" UUID;
ALTER TABLE "FlagShareAlert" ADD COLUMN "challengeFlagId" UUID;
ALTER TABLE "Instance"
ADD COLUMN "endpoints" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "kind" "DeployKind" NOT NULL DEFAULT 'SINGLE',
ADD COLUMN "networks" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "ChallengeFlag" (
    "id" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "name" VARCHAR(32) NOT NULL,
    "label" VARCHAR(64) NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "type" "FlagType" NOT NULL,
    "hash" TEXT,
    "regex" TEXT,
    "envVar" VARCHAR(64),
    "scoringType" "ScoringType" NOT NULL DEFAULT 'DYNAMIC',
    "initialValue" INTEGER NOT NULL DEFAULT 500,
    "minimumValue" INTEGER NOT NULL DEFAULT 100,
    "decay" INTEGER NOT NULL DEFAULT 20,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChallengeFlag_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ChallengeCompletion" (
    "id" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "firstBlood" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChallengeCompletion_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "InstanceContainer" (
    "id" UUID NOT NULL,
    "instanceId" UUID NOT NULL,
    "hostName" VARCHAR(32) NOT NULL,
    "containerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InstanceContainer_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Attackbox" (
    "id" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "startedById" UUID NOT NULL,
    "status" "AttackboxStatus" NOT NULL DEFAULT 'STARTING',
    "containerId" TEXT,
    "ips" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),
    CONSTRAINT "Attackbox_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ChallengeCheck" (
    "id" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "requestedById" UUID,
    "status" "CheckStatus" NOT NULL DEFAULT 'RUNNING',
    "output" TEXT NOT NULL DEFAULT '',
    "exitCode" INTEGER,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "ChallengeCheck_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ChallengeFlag_challengeId_name_key" ON "ChallengeFlag"("challengeId", "name");
CREATE UNIQUE INDEX "ChallengeCompletion_challengeId_teamId_key" ON "ChallengeCompletion"("challengeId", "teamId");
CREATE UNIQUE INDEX "InstanceContainer_instanceId_hostName_key" ON "InstanceContainer"("instanceId", "hostName");

-- ==== BEGIN DATA MIGRATION (idempotent: every statement is guarded) ====
-- Every v1 challenge becomes one flag named "flag" with its old type, hash, regex and scoring.
INSERT INTO "ChallengeFlag" ("id", "challengeId", "name", "label", "order", "type", "hash", "regex", "envVar", "scoringType", "initialValue", "minimumValue", "decay")
SELECT gen_random_uuid(), c."id", 'flag', 'Flag', 0, c."flagType", c."flagHash", c."flagRegex",
       CASE WHEN c."flagType" = 'DYNAMIC' THEN 'FLAG' END,
       c."scoringType", c."initialValue", c."minimumValue", c."decay"
FROM "Challenge" c
WHERE NOT EXISTS (SELECT 1 FROM "ChallengeFlag" f WHERE f."challengeId" = c."id");

-- v1 instances become a single deployment with one host "main" (NormalizedDeploy shape).
UPDATE "Challenge" c
SET "deployKind" = 'SINGLE',
    "ttlSec" = c."instanceTtlSec",
    "deploySpec" = jsonb_build_object(
      'kind', 'single', 'security', 'strict', 'ttl', c."instanceTtlSec", 'attackbox', false,
      'networks', jsonb_build_array('default'), 'attackboxNetworks', jsonb_build_array('default'),
      'hosts', jsonb_build_array(jsonb_build_object(
        'name', 'main', 'image', c."imageName", 'networks', jsonb_build_array('default'),
        'entry', true, 'security', 'strict', 'readonlyRootfs', c."readonlyRootfs",
        'expose', jsonb_build_array(jsonb_build_object(
          'port', c."internalPort",
          'protocol', CASE WHEN c."instanceType" = 'HTTP' THEN 'http' ELSE 'tcp' END,
          'label', CASE WHEN c."instanceType" = 'HTTP' THEN 'Web' ELSE 'Service' END)))))
WHERE c."instanceType" <> 'NONE' AND c."imageName" IS NOT NULL AND c."internalPort" IS NOT NULL
  AND c."deploySpec" IS NULL;

-- Solves, correct submissions and share alerts point to the challenge's single flag.
UPDATE "Solve" s SET "challengeFlagId" = f."id"
FROM "ChallengeFlag" f
WHERE f."challengeId" = s."challengeId" AND f."name" = 'flag' AND s."challengeFlagId" IS NULL;
UPDATE "Submission" s SET "challengeFlagId" = f."id"
FROM "ChallengeFlag" f
WHERE f."challengeId" = s."challengeId" AND f."name" = 'flag' AND s."correct" AND s."challengeFlagId" IS NULL;
UPDATE "FlagShareAlert" a SET "challengeFlagId" = f."id"
FROM "ChallengeFlag" f
WHERE f."challengeId" = a."challengeId" AND f."name" = 'flag' AND a."challengeFlagId" IS NULL;

-- With one flag, every solve is a completion (same first blood, same time).
INSERT INTO "ChallengeCompletion" ("id", "challengeId", "teamId", "userId", "firstBlood", "completedAt")
SELECT gen_random_uuid(), s."challengeId", s."teamId", s."userId", s."firstBlood", s."createdAt"
FROM "Solve" s
ON CONFLICT ("challengeId", "teamId") DO NOTHING;

-- Instances: container, network and published port move to the v2 columns.
INSERT INTO "InstanceContainer" ("id", "instanceId", "hostName", "containerId")
SELECT gen_random_uuid(), i."id", 'main', i."containerId"
FROM "Instance" i
WHERE i."containerId" IS NOT NULL
ON CONFLICT ("instanceId", "hostName") DO NOTHING;
UPDATE "Instance" SET "networks" = ARRAY["networkId"]
WHERE "networkId" IS NOT NULL AND cardinality("networks") = 0;
UPDATE "Instance" i
SET "endpoints" = jsonb_build_array(jsonb_build_object(
      'hostName', 'main', 'port', i."hostPort", 'internalPort', c."internalPort",
      'protocol', CASE WHEN c."instanceType" = 'HTTP' THEN 'http' ELSE 'tcp' END,
      'label', CASE WHEN c."instanceType" = 'HTTP' THEN 'Web' ELSE 'Service' END))
FROM "Challenge" c
WHERE c."id" = i."challengeId" AND i."hostPort" IS NOT NULL AND c."internalPort" IS NOT NULL
  AND i."endpoints" = '[]'::jsonb;
-- ==== END DATA MIGRATION ====

-- Constraints
ALTER TABLE "Solve" ALTER COLUMN "challengeFlagId" SET NOT NULL;
DROP INDEX "Solve_challengeId_teamId_key";
CREATE INDEX "Solve_challengeId_teamId_idx" ON "Solve"("challengeId", "teamId");
CREATE UNIQUE INDEX "Solve_challengeFlagId_teamId_key" ON "Solve"("challengeFlagId", "teamId");
CREATE INDEX "ChallengeCompletion_teamId_idx" ON "ChallengeCompletion"("teamId");
CREATE INDEX "Attackbox_teamId_status_idx" ON "Attackbox"("teamId", "status");
CREATE INDEX "Attackbox_status_expiresAt_idx" ON "Attackbox"("status", "expiresAt");
CREATE INDEX "ChallengeCheck_challengeId_createdAt_idx" ON "ChallengeCheck"("challengeId", "createdAt");
-- At most one active attackbox per team; a final guard behind the Redis lock.
CREATE UNIQUE INDEX "attackbox_active_unique" ON "Attackbox"("teamId") WHERE "status" IN ('STARTING', 'RUNNING');

ALTER TABLE "Submission" ADD CONSTRAINT "Submission_challengeFlagId_fkey" FOREIGN KEY ("challengeFlagId") REFERENCES "ChallengeFlag"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Solve" ADD CONSTRAINT "Solve_challengeFlagId_fkey" FOREIGN KEY ("challengeFlagId") REFERENCES "ChallengeFlag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FlagShareAlert" ADD CONSTRAINT "FlagShareAlert_challengeFlagId_fkey" FOREIGN KEY ("challengeFlagId") REFERENCES "ChallengeFlag"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChallengeFlag" ADD CONSTRAINT "ChallengeFlag_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "Challenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChallengeCompletion" ADD CONSTRAINT "ChallengeCompletion_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "Challenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChallengeCompletion" ADD CONSTRAINT "ChallengeCompletion_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChallengeCompletion" ADD CONSTRAINT "ChallengeCompletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InstanceContainer" ADD CONSTRAINT "InstanceContainer_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "Instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Attackbox" ADD CONSTRAINT "Attackbox_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Attackbox" ADD CONSTRAINT "Attackbox_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChallengeCheck" ADD CONSTRAINT "ChallengeCheck_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "Challenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChallengeCheck" ADD CONSTRAINT "ChallengeCheck_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Drop the v1 columns (now in ChallengeFlag, deploySpec, InstanceContainer and endpoints)
ALTER TABLE "Challenge" DROP COLUMN "decay",
DROP COLUMN "flagHash",
DROP COLUMN "flagRegex",
DROP COLUMN "flagType",
DROP COLUMN "imageName",
DROP COLUMN "initialValue",
DROP COLUMN "instanceTtlSec",
DROP COLUMN "instanceType",
DROP COLUMN "internalPort",
DROP COLUMN "minimumValue",
DROP COLUMN "scoringType";
ALTER TABLE "Instance" DROP COLUMN "containerId",
DROP COLUMN "hostPort",
DROP COLUMN "networkId";
DROP TYPE "InstanceType";
