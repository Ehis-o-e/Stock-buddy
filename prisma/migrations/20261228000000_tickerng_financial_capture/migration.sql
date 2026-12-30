CREATE TABLE "TickerngFinancialCapture" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "payload" BYTEA NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "dataVersion" TEXT,
    "asOf" TEXT,
    "firstRetrievedAt" TIMESTAMP(3) NOT NULL,
    "lastRetrievedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TickerngFinancialCapture_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TickerngFinancialCapture_companyId_scope_contentHash_key"
    ON "TickerngFinancialCapture"("companyId", "scope", "contentHash");

CREATE INDEX "TickerngFinancialCapture_companyId_scope_lastRetrievedAt_idx"
    ON "TickerngFinancialCapture"("companyId", "scope", "lastRetrievedAt");

ALTER TABLE "TickerngFinancialCapture" ADD CONSTRAINT "TickerngFinancialCapture_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
