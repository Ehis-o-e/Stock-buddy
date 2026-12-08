import { z } from 'zod';
import { tickerSchema } from '../companies/company.schema';

const text = z.string().trim().min(1).max(500);
const providerDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
    .transform((value) => new Date(value));
const decimalText = z.union([
    z.number().finite(),
    z.string().trim().min(1).regex(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/)
]).transform((value) => typeof value === 'number' ? String(value) : value);

export const statementQuery = z.enum(['income', 'balance', 'cashflow', 'all']);
export const scopeQuery = z.enum(['group', 'company']);
export const periodType = z.enum(['UNKNOWN', 'FY', 'H1', 'Q1', 'Q2', 'Q3', 'Q4']);
export const metricCode = z.enum([
    'REVENUE', 'NET_INCOME', 'TOTAL_ASSETS', 'TOTAL_LIABILITIES', 'OPERATING_CASH_FLOW'
]);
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

// Parse the documented TickerNG line fields before financial normalization.
export const tickerngFinancialLine = z.object({
    symbol: tickerSchema,
    lineItem: text,
    value: decimalText,
    unit: text,
    naira: decimalText.nullish(),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).nullish(),
    checks: z.enum(['ok', 'fail', 'unverified', 'unchecked']).nullish(),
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

const tickerngFinancialItem = tickerngFinancialLine.omit({ symbol: true });

const tickerngFinancialEnvelope = z.object({
    symbol: tickerSchema,
    items: z.array(tickerngFinancialItem).max(5_000)
}).transform(({ symbol, items }) => items.map((item) => ({ ...item, symbol })));

// Accept a line, a line array, or the documented envelope returned by the live endpoint.
export const tickerngFinancialResponse = z.union([
    z.array(tickerngFinancialLine).max(5_000),
    tickerngFinancialLine,
    tickerngFinancialEnvelope
]).transform((value) => Array.isArray(value) ? value : [value]);

export type FinancialQuery = z.infer<typeof financialQuery>;
export type FinancialMetricCode = z.infer<typeof metricCode>;
export type FinancialStatementType = z.infer<typeof statementType>;
export type FinancialStatementBasis = z.infer<typeof statementBasis>;
export type FinancialPeriodType = z.infer<typeof periodType>;
export type FinancialPeriodBasis = z.infer<typeof periodBasis>;
export type FinancialFlowType = z.infer<typeof flowType>;
export type ProviderCheckStatus = z.infer<typeof providerCheckStatus>;
export type ConsistencyStatus = z.infer<typeof consistencyStatus>;
export type TickerngFinancialLine = z.infer<typeof tickerngFinancialLine>;

export type FinancialMetricDraft = {
    metricCode: FinancialMetricCode;
    value: string;
    reportedValue: string;
    currency: string;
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
    verificationStatus: 'UNVERIFIED';
    extractionOrigin: 'PROVIDER_SUPPLIED';
    providerCheckStatus: ProviderCheckStatus;
    consistencyStatus: ConsistencyStatus;
    consistencyNote: string | null;
    sourcePageNumber: number | null;
    sourceRow: string | null;
    providerSourceUrl: string | null;
    sourceDocumentId: string | null;
    reportedAt: Date | null;
    ingestionKey: string;
};

export type FinancialProviderQuery = Pick<FinancialQuery, 'period' | 'statement' | 'scope'> & {
    includeUnverified: boolean;
};
