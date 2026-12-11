-- Generative AI performance from Search Console (scope=generativeAi) and creator profiles.
CREATE TABLE "AiDailyMetric" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "siteId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "searchType" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT '',
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    CONSTRAINT "AiDailyMetric_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AiDailyMetric_siteId_searchType_dimension_date_idx" ON "AiDailyMetric"("siteId", "searchType", "dimension", "date");

CREATE TABLE "CreatorProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "siteUrl" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "CreatorProfile_userId_siteUrl_key" ON "CreatorProfile"("userId", "siteUrl");

CREATE TABLE "CreatorAiDaily" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "searchType" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    CONSTRAINT "CreatorAiDaily_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CreatorProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CreatorAiDaily_profileId_searchType_date_idx" ON "CreatorAiDaily"("profileId", "searchType", "date");
