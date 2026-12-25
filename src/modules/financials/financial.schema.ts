import { z } from 'zod';
import { FinancialUnitKind, type FinancialMetricCode } from '@prisma/client';
import { tickerSchema } from '../companies/company.schema';

const text = z.string().trim().min(1).max(500);
const reportedLabel = z.string().max(500).refine((label) => label.trim().length > 0);
const providerDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
    .transform((value) => new Date(value));
// Plain amounts allow scientific notation. Printed amounts use comma-separated groups of three digits.
const plainDecimal = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const groupedDecimal = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const decimalText = z.union([
    z.number().finite().refine((value) => !Number.isInteger(value) || Number.isSafeInteger(value)),
    z.string().trim().min(1).max(128).refine((value) => plainDecimal.test(value) || groupedDecimal.test(value))
]).transform((value) => String(value).split(',').join(''));
const missingAmount = z.string().trim().toLowerCase().pipe(z.enum(['', '-', '–', '—', 'n/a'])).transform(() => null);
const reportedAmount = z.union([decimalText, missingAmount]).nullish();

export const statementQuery = z.enum(['income', 'balance', 'cashflow', 'all']);
export const scopeQuery = z.enum(['group', 'company']);
export const periodType = z.enum(['UNKNOWN', 'FY', 'H1', 'Q1', 'Q2', 'Q3', 'Q4']);
export const statementType = z.enum(['INCOME', 'BALANCE', 'CASHFLOW']);
export const statementBasis = z.enum(['CONSOLIDATED', 'STANDALONE']);
export const periodBasis = z.enum(['UNKNOWN', 'STANDALONE', 'YEAR_TO_DATE']);
export const flowType = z.enum(['FLOW', 'STOCK']);
export const providerCheckStatus = z.enum(['UNVERIFIED', 'OK', 'FAIL']);
export const consistencyStatus = z.enum(['NOT_CHECKED', 'PASSED', 'DISCREPANCY']);

const pageSize = z.string().regex(/^\d{1,2}$/).transform(Number)
    .pipe(z.number().int().min(1).max(50));
const year = z.string().regex(/^\d{4}$/).transform(Number)
    .pipe(z.number().int().min(1).max(9999));

export const financialQuery = z.object({
    year: year.optional(),
    period: text.max(40).optional(),
    statement: statementQuery.default('all'),
    scope: scopeQuery.default('group'),
    limit: pageSize.default(20),
    cursor: z.string().regex(/^[A-Za-z0-9_-]+$/).max(200).optional()
});

const sourceCitation = z.object({
    page: z.number().int().positive().max(2_147_483_647).nullish(),
    row: text.nullish(),
    rowText: text.nullish(),
    url: z.url().max(2048).nullish(),
    href: z.url().max(2048).nullish(),
    sourceUrl: z.url().max(2048).nullish()
});

/** Parse TickerNG line fields. A restatement label identifies a revision without confirming an arithmetic check. */
export const tickerngFinancialLine = z.object({
    symbol: tickerSchema,
    lineItem: reportedLabel,
    label: z.string().max(500).nullish(),
    value: reportedAmount,
    unit: text,
    naira: reportedAmount,
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).nullish(),
    checks: z.string().trim().min(1).max(64).nullish(),
    source: sourceCitation.nullish(),
    sourceUrl: z.url().max(2048).nullish(),
    statement: statementQuery.exclude(['all']).nullish(),
    scope: scopeQuery.nullish(),
    period: text.nullish(),
    periodType: periodType.exclude(['UNKNOWN']).nullish(),
    fiscalYear: z.number().int().min(1).max(9999).nullish(),
    periodStart: providerDate.nullish(),
    periodEnd: providerDate.nullish(),
    cumulative: z.boolean().nullish(),
    reportedAt: providerDate.nullish()
});

// The observed all-statements response for Dangote has 11,058 rows.
const providerRows = z.array(z.unknown()).max(20_000);

const tickerngFinancialEnvelope = z.object({
    symbol: tickerSchema,
    items: providerRows,
    scope: scopeQuery.nullish(),
    statement: statementQuery.nullish()
}).transform(({ symbol, items, scope, statement }) => ({ symbol, rows: items, scope: scope ?? null, statement: statement ?? null }));

/** Validate batch structure before individual rows are examined. An envelope supplies issuer and scope when present. */
export const tickerngFinancialResponse = z.union([
    tickerngFinancialEnvelope,
    providerRows.transform((rows) => ({ symbol: null, rows, scope: null, statement: null })),
    z.looseObject({ symbol: tickerSchema, lineItem: reportedLabel, items: z.never().optional() }).transform((row) =>
        ({ symbol: row.symbol, rows: [row] as unknown[], scope: null, statement: null }))
]);

export type FinancialQuery = z.infer<typeof financialQuery>;
export type FinancialStatementType = z.infer<typeof statementType>;
export type FinancialStatementBasis = z.infer<typeof statementBasis>;
export type FinancialPeriodType = z.infer<typeof periodType>;
export type FinancialPeriodBasis = z.infer<typeof periodBasis>;
export type FinancialFlowType = z.infer<typeof flowType>;
export type ProviderCheckStatus = z.infer<typeof providerCheckStatus>;
export type ConsistencyStatus = z.infer<typeof consistencyStatus>;
export type TickerngFinancialLine = z.infer<typeof tickerngFinancialLine>;
export type TickerngFinancialBatch = z.infer<typeof tickerngFinancialResponse>;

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
    statementType: FinancialStatementType;
    statementBasis: FinancialStatementBasis;
    periodBasis: FinancialPeriodBasis;
    flowType: FinancialFlowType;
    cumulative: boolean | null;
    verificationStatus: 'UNVERIFIED' | 'VERIFIED';
    extractionOrigin: 'PROVIDER_SUPPLIED' | 'INDEPENDENT_PDF_EXTRACTION';
    providerCheckStatus: ProviderCheckStatus;
    consistencyStatus: ConsistencyStatus;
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

export type FinancialProviderQuery = Pick<FinancialQuery, 'period' | 'statement' | 'scope'> & {
    includeUnverified: boolean;
};

/** Selects displayed fiscal years in one statement basis, with one preceding year for comparison. */
export type HistoryOptions = {
    years: number;
    basis: FinancialStatementBasis;
};

/** Accounting definitions recognized by historical analysis. A stored metric code can be broader. */
export const historicalConcept = z.enum([
    'REVENUE', 'TOTAL_NET_INCOME', 'ORDINARY_NET_INCOME', 'BASIC_EPS', 'DILUTED_EPS', 'GROSS_PROFIT',
    'OPERATING_EBIT', 'EBITDA', 'DEPRECIATION_IN_EBIT', 'AMORTISATION_IN_EBIT', 'TOTAL_ASSETS', 'ORDINARY_EQUITY'
]);

export type HistoricalConcept = z.infer<typeof historicalConcept>;

/** A base-unit amount and its public provenance. Null definition or unit makes a fact ineligible. */
export const historicalFact = z.object({
    id: z.string(), companyId: z.string(), metricCode: z.string(), definition: historicalConcept.nullable(),
    value: z.string().regex(/^-?\d+(?:\.\d+)?$/), reportedValue: z.string().regex(/^-?\d+(?:\.\d+)?$/),
    reportedUnit: z.string(), currency: z.string().nullable(), unit: z.enum(FinancialUnitKind).nullable(),
    fiscalYear: z.number().int().min(1).max(9999), periodLabel: z.string(),
    periodStart: z.iso.date().nullable(), periodEnd: z.iso.date().nullable(),
    statementType, statementBasis, periodBasis, flowType,
    // A stored statement-basis tag can originate from the import request.
    scopeEvidence: z.enum(['STORED_TAG', 'SOURCE_CONFIRMED']),
    // EPS growth needs a consistent ordinary-share and corporate-action basis across both years.
    shareBasis: z.string().nullable(),
    verificationStatus: z.enum(['UNVERIFIED', 'VERIFIED']),
    verificationNote: z.string().optional(),
    extractionOrigin: z.enum(['PROVIDER_SUPPLIED', 'INDEPENDENT_PDF_EXTRACTION']),
    providerCheckStatus, consistencyStatus,
    restatesId: z.string().nullable(),
    // Only a source-confirmed correction can populate this link. Imported restatesId is heuristic.
    confirmedSupersedesId: z.string().nullable(),
    source: z.object({
        documentId: z.string().nullable(), checksum: z.string().nullable(), revision: z.string().nullable(),
        originalUrl: z.string().nullable(), providerUrl: z.string().nullable(), provider: z.string().nullable(),
        page: z.object({ number: z.number().int().positive(), kind: z.enum(['PDF_POSITION', 'PROVIDER_UNSPECIFIED']) }).nullable(),
        linkage: z.enum(['STORED_URL_MATCH', 'STORED_DOCUMENT_REFERENCE', 'PROVIDER_CITATION_ONLY', 'NONE'])
    })
});

export type HistoricalFact = z.infer<typeof historicalFact>;

/** Only complete reads may be used to resolve competing versions within the requested window. */
export type HistoryRead = {
    anchorYear: number | null;
    anchorStatus: 'CONFIRMED' | 'LABEL_ONLY' | 'NONE';
    truncated: boolean;
    facts: HistoricalFact[];
};
