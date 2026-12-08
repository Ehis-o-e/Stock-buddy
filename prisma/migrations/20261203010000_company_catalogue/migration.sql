CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "CompanyListingStatus" AS ENUM ('UNKNOWN', 'ACTIVE', 'SUSPENDED', 'DELISTED');

-- CreateEnum
CREATE TYPE "CompanyAliasSource" AS ENUM ('PROVIDER', 'GENERATED');

-- CreateEnum
CREATE TYPE "CompanyAliasVerification" AS ENUM ('VERIFIED', 'UNVERIFIED');

-- CreateTable
CREATE TABLE "Company" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "ticker" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "sectorId" UUID NOT NULL,
    "description" TEXT,
    "listingStatus" "CompanyListingStatus" NOT NULL DEFAULT 'UNKNOWN',
    "source" TEXT,
    "sourceUrl" TEXT,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sector" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyAlias" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "alias" TEXT NOT NULL,
    "normalizedAlias" TEXT NOT NULL,
    "sourceType" "CompanyAliasSource" NOT NULL,
    "verificationStatus" "CompanyAliasVerification" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Company_sectorId_idx" ON "Company"("sectorId");

-- CreateIndex
CREATE INDEX "Company_normalizedName_idx" ON "Company"("normalizedName");

-- CreateIndex
CREATE INDEX "Company_normalizedName_trgm" ON "Company" USING GIN ("normalizedName" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "Company_exchange_ticker_key" ON "Company"("exchange", "ticker");

-- CreateIndex
CREATE UNIQUE INDEX "Sector_normalizedName_key" ON "Sector"("normalizedName");

-- CreateIndex
CREATE INDEX "CompanyAlias_normalizedAlias_idx" ON "CompanyAlias"("normalizedAlias");

-- CreateIndex
CREATE INDEX "CompanyAlias_normalizedAlias_trgm" ON "CompanyAlias" USING GIN ("normalizedAlias" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyAlias_companyId_normalizedAlias_key" ON "CompanyAlias"("companyId", "normalizedAlias");

-- AddForeignKey
ALTER TABLE "Company" ADD CONSTRAINT "Company_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "Sector"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyAlias" ADD CONSTRAINT "CompanyAlias_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
