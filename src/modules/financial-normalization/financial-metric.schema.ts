import { z } from 'zod';
import type { FinancialConsistencyStatus, FinancialFlowType, FinancialMetricCode,
    FinancialPeriodBasis, FinancialProviderCheckStatus, FinancialUnitKind } from '@prisma/client';

export const statementQuery = z.enum(['income', 'balance', 'cashflow', 'all']);
export const scopeQuery = z.enum(['group', 'company']);
export const periodType = z.enum(['UNKNOWN', 'FY', 'H1', 'Q1', 'Q2', 'Q3', 'Q4']);
export const statementType = z.enum(['INCOME', 'BALANCE', 'CASHFLOW']);
export const statementBasis = z.enum(['CONSOLIDATED', 'STANDALONE']);

/** Select the rows to normalize without including HTTP pagination. */
export type FinancialSelection = {
    statement: z.infer<typeof statementQuery>;
    scope: z.infer<typeof scopeQuery>;
    year?: number;
    period?: string;
};

export type FinancialStatementType = z.infer<typeof statementType>;
export type FinancialStatementBasis = z.infer<typeof statementBasis>;
export type FinancialPeriodType = z.infer<typeof periodType>;

type FiscalDateCitation = { checksum: string; originalUrl: string; page: number };

/** An amount in base currency units. An explicit zero requires its own evidence. */
type ReviewedDeduction = { amount: string; currency: string; source: FiscalDateCitation };

/** Accounting facts reviewed for one annual column and statement scope. */
type ReviewedAccounting = {
    earningsPerShare?: { basisKey: string; source: FiscalDateCitation };
    nonOrdinaryEquity?: ReviewedDeduction;
    nonOrdinaryEarnings?: ReviewedDeduction;
    absentNonControllingEquity?: FiscalDateCitation;
};

/** Filing provenance for a resolved observation. All page numbers are one-based physical PDF positions. */
export type FinancialPeriodEvidence = {
    method: 'PROVIDER_DATES' | 'PROVIDER_LABEL' | 'FILING_CELL';
    originalKey: string;
    accounting?: ReviewedAccounting;
    calendar: {
        start: string;
        end: string;
        kind: 'ANNUAL' | 'TRANSITION';
        opening: FiscalDateCitation;
        closing: FiscalDateCitation;
        continuity?: FiscalDateCitation;
    };
};

/** A normalized amount with its reported unit, dates, and original source citation. */
export type FinancialMetricDraft = {
    metricCode: FinancialMetricCode;
    value: string;
    reportedValue: string;
    currency: string | null;
    unitKind?: FinancialUnitKind;
    reportedLabel?: string;
    dictionaryVersion?: number;
    reportedUnit: string;
    fiscalYear: number | null;
    periodType: FinancialPeriodType;
    periodLabel: string;
    periodStart: Date | null;
    periodEnd: Date | null;
    periodReviewStatus?: 'UNCONFIRMED' | 'RESOLVED_ORIGINAL';
    periodEvidence?: FinancialPeriodEvidence;
    statementType: FinancialStatementType;
    statementBasis: FinancialStatementBasis;
    periodBasis: FinancialPeriodBasis;
    flowType: FinancialFlowType;
    cumulative: boolean | null;
    verificationStatus: 'UNVERIFIED' | 'VERIFIED';
    extractionOrigin: 'PROVIDER_SUPPLIED' | 'INDEPENDENT_PDF_EXTRACTION';
    dataProvider?: string | null;
    providerCheckStatus: FinancialProviderCheckStatus;
    consistencyStatus: FinancialConsistencyStatus;
    consistencyNote: string | null;
    sourcePageNumber: number | null;
    sourceRow: string | null;
    providerSourceUrl: string | null;
    sourceDocumentId: string | null;
    reportedAt: Date | null;
    ingestionKey: string;
    // Older imports omitted TickerNG's rowText from this key. Reuse only when the stored citation text matches.
    legacyIngestionKey?: string;
};

