import { z } from 'zod';
import { historicalConcept, historicalFact, statementBasis } from '../financials/financial.schema';
import { initialFiscalYearCount } from '../financials/financial-period';

/** Accepts one to ten fiscal years and one statement basis. Defaults to the initial five-year consolidated view. */
export const analysisQuery = z.strictObject({
    years: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(10)).default(initialFiscalYearCount),
    basis: statementBasis.default('CONSOLIDATED')
});

export type AnalysisOptions = z.infer<typeof analysisQuery>;

const fiscalWindow = z.object({
    fiscalYear: z.number().int().min(1).max(9999),
    start: z.iso.date().nullable(), end: z.iso.date().nullable(),
    status: z.enum(['CONFIRMED', 'LABEL_ONLY', 'MISSING', 'AMBIGUOUS'])
});

export type FiscalWindow = z.infer<typeof fiscalWindow>;

const gapReason = z.enum([
    'NO_RECORD', 'INCOMPLETE_COVERAGE', 'PERIOD_UNCONFIRMED', 'UNKNOWN_ACCOUNTING_DEFINITION',
    'UNIT_UNCONFIRMED', 'CHECK_FAILED', 'INCOMPATIBLE_CANDIDATES', 'UNRESOLVED_VERSION', 'INSUFFICIENT_YEAR_SPAN'
]);

export type GapReason = z.infer<typeof gapReason>;

const calculationId = z.enum([
    'revenue_growth', 'net_income_growth', 'basic_eps_growth', 'diluted_eps_growth', 'gross_margin',
    'operating_margin', 'ebitda_margin', 'net_margin', 'roa', 'roe', 'revenue_cagr'
]);

export type CalculationId = z.infer<typeof calculationId>;

const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const operand = z.object({ role: z.string(), inputId: z.string(), corroboratingInputIds: z.array(z.string()) });
const missingInput = z.object({
    role: z.string(), code: historicalConcept, fiscalYear: z.number().int().nullable(),
    start: z.iso.date().nullable(), end: z.iso.date().nullable(), reason: gapReason, candidateIds: z.array(z.string())
});

export type MissingInput = z.infer<typeof missingInput>;

const warning = z.enum(['UNVERIFIED_INPUT', 'SCOPE_FROM_STORED_TAG', 'TURNAROUND', 'PROFIT_TO_LOSS', 'INTERVENING_YEARS_MISSING']);
const issue = z.enum(['NONPOSITIVE_BASE', 'NEGATIVE_REVENUE', 'ZERO_EARNINGS_BASE', 'NEGATIVE_EARNINGS_BASE',
    'NONPOSITIVE_ASSETS', 'NONPOSITIVE_EQUITY', 'NEGATIVE_DEPRECIATION_OR_AMORTISATION', 'INCOMPATIBLE_INPUTS']);

export type CalculationWarning = z.infer<typeof warning>;
export type CalculationIssue = z.infer<typeof issue>;

const calculation = z.object({
    resultId: z.string(), calculationId, formula: z.object({ version: z.string(), expression: z.string() }),
    period: fiscalWindow, comparisonPeriod: fiscalWindow.nullable(), scope: statementBasis,
    unit: z.literal('PERCENT'), inputs: z.array(operand), warnings: z.array(warning),
    derivation: z.object({ expression: z.string(), value: decimal, currency: z.string() }).nullable()
});

/** Identifies named operands and preserves percentage, missing data, and invalid calculations as distinct outcomes. */
const calculationResult = z.discriminatedUnion('status', [
    calculation.extend({ status: z.literal('CALCULATED'), value: decimal }),
    calculation.extend({ status: z.literal('UNAVAILABLE'), value: z.null(), missing: z.array(missingInput),
        issues: z.array(issue) }),
    calculation.extend({ status: z.literal('INVALID'), value: z.null(), issues: z.array(issue) })
]);

export type CalculationResult = z.infer<typeof calculationResult>;

export const historicalCoverage = z.object({
    anchorYear: z.number().int().min(1).max(9999).nullable(), anchorStatus: z.enum(['CONFIRMED', 'LABEL_ONLY', 'NONE']),
    truncated: z.boolean(), periods: z.array(fiscalWindow), comparisonPeriod: fiscalWindow.nullable()
});

export type HistoricalCoverage = z.infer<typeof historicalCoverage>;

/** Checks completed snapshot JSON. The result holds operand IDs and the catalog holds each fact once. */
export const historicalSnapshotPayload = z.object({
    inputReferences: z.array(historicalFact),
    result: z.object({
        version: z.literal(1), coverage: historicalCoverage, results: z.array(calculationResult),
        revenueCagr: calculationResult.nullable(),
        limitations: z.array(z.enum(['NO_ANNUAL_HISTORY', 'FISCAL_DATES_UNCONFIRMED', 'INCOMPLETE_COVERAGE']))
    })
});

export type HistoricalSnapshotPayload = z.infer<typeof historicalSnapshotPayload>;
