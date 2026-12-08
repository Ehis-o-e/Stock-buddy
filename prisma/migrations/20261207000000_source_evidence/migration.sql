BEGIN;

-- CreateEnum
CREATE TYPE "SourceIngestionStatus" AS ENUM ('DISCOVERED', 'EXTRACTED');

-- CreateEnum
CREATE TYPE "SourceExtractionOrigin" AS ENUM ('INDEPENDENT_PDF_EXTRACTION', 'TICKERNG_PROVIDED_EVIDENCE');

-- CreateEnum
CREATE TYPE "SourceVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED');

-- CreateTable
CREATE TABLE "SourceDocument" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT,
    "title" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "reportingPeriod" TEXT,
    "revision" TEXT,
    "checksum" TEXT,
    "metadataKey" TEXT NOT NULL,
    "versionKey" TEXT NOT NULL,
    "ingestionStatus" "SourceIngestionStatus" NOT NULL DEFAULT 'DISCOVERED',
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retrievedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SourceDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourcePassage" (
    "id" UUID NOT NULL,
    "sourceDocumentId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "pageNumber" INTEGER,
    "section" TEXT,
    "extractionOrigin" "SourceExtractionOrigin" NOT NULL,
    "verificationStatus" "SourceVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "dedupKey" TEXT NOT NULL,
    "extractedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourcePassage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SourceDocument_versionKey_key" ON "SourceDocument"("versionKey");

-- CreateIndex
CREATE INDEX "SourceDocument_companyId_createdAt_id_idx" ON "SourceDocument"("companyId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SourcePassage_sourceDocumentId_dedupKey_key" ON "SourcePassage"("sourceDocumentId", "dedupKey");

-- AddForeignKey
ALTER TABLE "SourceDocument" ADD CONSTRAINT "SourceDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourcePassage" ADD CONSTRAINT "SourcePassage_sourceDocumentId_fkey" FOREIGN KEY ("sourceDocumentId") REFERENCES "SourceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
