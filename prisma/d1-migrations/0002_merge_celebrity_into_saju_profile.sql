PRAGMA foreign_keys=OFF;

CREATE TABLE "User-Profile_new" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "userId" INTEGER,
  "slug" TEXT,
  "isCelebrity" BOOLEAN NOT NULL DEFAULT 0,
  "imageUrl" TEXT,
  "viewCount" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL,
  "year" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "hour" TEXT,
  "minute" TEXT,
  "calendar" TEXT NOT NULL,
  "gender" TEXT NOT NULL,
  "country" TEXT,
  "city" TEXT,
  "calculationMethod" TEXT,
  "context" TEXT,
  "bloodType" TEXT,
  "mbti" TEXT,
  "constellation" TEXT,
  "palmistry" TEXT,
  "physiognomy" TEXT,
  "geomancy" TEXT,
  "groupName" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL DEFAULT (datetime('now', 'utc')),
  "updatedAt" TEXT NOT NULL,
  CONSTRAINT "User-Profile_new_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "User-Profile_new" (
  "id","userId","slug","isCelebrity","imageUrl","viewCount","name","year","month","day","hour","minute",
  "calendar","gender","country","city","calculationMethod","context","bloodType","mbti","constellation",
  "palmistry","physiognomy","geomancy","groupName","sortOrder","createdAt","updatedAt"
)
SELECT
  "id","userId",NULL,0,NULL,0,"name","year","month","day","hour","minute",
  "calendar","gender","country","city","calculationMethod","context","bloodType","mbti","constellation",
  "palmistry","physiognomy","geomancy","groupName","sortOrder","createdAt","updatedAt"
FROM "User-Profile";

INSERT INTO "User-Profile_new" (
  "userId","slug","isCelebrity","imageUrl","viewCount","name","year","month","day","hour","minute",
  "calendar","gender","country","city","calculationMethod","sortOrder","createdAt","updatedAt"
)
SELECT
  NULL,c.id,1,c.imageUrl,c.viewCount,
  COALESCE((SELECT kt.name FROM "Celebrity-Translation" kt WHERE kt."celebrityId"=c.id AND kt."languageCode"='ko'), c.id),
  printf('%04d', c.birthYear),
  printf('%02d', c.birthMonth),
  printf('%02d', c.birthDay),
  CASE WHEN c.birthHour IS NULL THEN NULL ELSE printf('%02d', c.birthHour) END,
  CASE WHEN c.birthMinute IS NULL THEN NULL ELSE printf('%02d', c.birthMinute) END,
  CASE c.calendar WHEN 'LUNAR' THEN '음력' ELSE '양력' END,
  CASE c.gender WHEN 'FEMALE' THEN '여자' ELSE '남자' END,
  c.country,c.city,c.calculationMethod,0,c.createdAt,c.updatedAt
FROM "Celebrity" c;

CREATE UNIQUE INDEX "User-Profile_slug_key" ON "User-Profile_new"("slug");
CREATE INDEX "User-Profile_isCelebrity_createdAt_idx" ON "User-Profile_new"("isCelebrity","createdAt");
CREATE INDEX "User-Profile_userId_groupName_sortOrder_idx" ON "User-Profile_new"("userId","groupName","sortOrder");

DROP TABLE "User-Profile";
ALTER TABLE "User-Profile_new" RENAME TO "User-Profile";

CREATE TABLE "User-Profile-Translation" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "profileId" INTEGER NOT NULL,
  "languageCode" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "occupation" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "aiResponse" TEXT,
  CONSTRAINT "User-Profile-Translation_profileId_fkey"
    FOREIGN KEY ("profileId") REFERENCES "User-Profile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "User-Profile-Translation"
  ("profileId","languageCode","name","occupation","description","aiResponse")
SELECT p.id,t."languageCode",t.name,t.occupation,t.description,t.aiResponse
FROM "Celebrity-Translation" t
JOIN "User-Profile" p ON p.slug=t."celebrityId";

CREATE UNIQUE INDEX "User-Profile-Translation_profileId_languageCode_key"
  ON "User-Profile-Translation"("profileId","languageCode");

DROP TABLE "Celebrity-Translation";
DROP TABLE "Celebrity";

PRAGMA foreign_keys=ON;
