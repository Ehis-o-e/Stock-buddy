import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { throwAppError } from '@app-core/errors';
import { findByTicker } from '../companies/company.repository';
import { tickerSchema } from '../companies/company.schema';
import { sourceRecord } from '../sources/source.schema';
import { registerDocument } from '../sources/source.service';
import { z } from 'zod';
import { hasConsistentFinancialUnit } from './financial-units';
import { financialDate, isFullFiscalYear } from './financial-period';
import { listProviderNetIncomeForReview, saveMetrics, type AnnualCandidate } from './financial.repository';
import type { FinancialMetricDraft } from './financial.schema';
import gtcoReview from './reviews/gtco-annual-income-2025.json';

export const reviewedAnnualProfitLabel = 'Profit for the year';

const pagePosition = z.number().int().min(1).max(500);

/** An operator-confirmed group income column. Page references are one-based physical PDF positions. */
const annualGroupColumn = z.strictObject({
    fiscalYear: z.number().int().min(1).max(9999),
    providerPeriodLabel: z.string().trim().min(1).max(500),
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    profitInNairaThousands: z.string().regex(/^-?\d{1,42}$/),
    incomeStatementPage: pagePosition,
    openingBalancePage: pagePosition
}).refine((column) => !Number.isNaN(Date.parse(column.periodEnd)) && isFullFiscalYear(column.periodStart, column.periodEnd), {
    message: 'Each column must cover a full fiscal year'
});

/** Describes reviewed facts and citation metadata. It contains no PDF bytes or copied passages. */
const annualIncomeReview = z.strictObject({
    ticker: tickerSchema,
    source: sourceRecord.extend({ documentType: z.literal('annual'), reportingPeriod: z.string().regex(/^[1-9]\d{3}$/) }).strict(),
    columns: z.array(annualGroupColumn).min(1).max(10)
}).refine(({ columns, source }) => new Set(columns.map(({ fiscalYear }) => fiscalYear)).size === columns.length &&
    columns.every(({ fiscalYear }) => fiscalYear <= Number(source.reportingPeriod)), {
    message: 'Each fiscal year must appear once and be no later than the annual filing year'
});

type AnnualReview = z.infer<typeof annualIncomeReview>;
type AnnualColumn = z.infer<typeof annualGroupColumn>;
type ReviewCompany = { id: string; ticker: string };
type ReviewedObservation = { column: AnnualColumn; value: string };

const bundledReviews = new Map([gtcoReview].map((input) => {
    const review = annualIncomeReview.parse(input);
    return [review.ticker, review] as const;
}));

/** Save independently reviewed total group profit for a full year, preserving each original provider figure. */
export async function registerReviewedAnnualIncome(input: unknown, authorized: boolean) {
    if (authorized !== true) return throwAppError('Annual filing review is restricted', 'FORBIDDEN');
    const review = annualIncomeReview.safeParse(input);
    if (!review.success) {
        return throwAppError('Invalid annual income review', 'VALIDATION_ERROR', {
            details: review.error.issues.map(({ path, message }) => ({ path, message }))
        });
    }
    const { ticker, columns } = review.data;
    const company = await findByTicker(ticker);
    if (!company) return throwAppError('Company not found', 'NOT_FOUND');
    const observations = await matchReviewedColumns(company.id, columns);
    const firstMissing = columns.find((column) => !observations.some((observation) => observation.column === column));
    if (firstMissing) {
        return throwAppError('No stored group net income matches the reviewed annual column', 'CONFLICT', {
            details: { ticker, fiscalYear: firstMissing.fiscalYear, periodLabel: firstMissing.providerPeriodLabel }
        });
    }
    return saveReviewedColumns(company, review.data, observations);
}

/** Apply filed evidence during a consolidated read when the matching provider figures are already stored. */
export async function applyBundledAnnualIncomeReview(company: ReviewCompany, annualRows: AnnualCandidate[], firstYear?: number) {
    const review = bundledReviews.get(company.ticker);
    if (!review) return false;

    const missing = review.columns.filter((column) => (firstYear === undefined || column.fiscalYear >= firstYear) &&
        !annualRows.some((row) => row.sourceDocumentId && row.sourceDocument?.sourceUrl === review.source.sourceUrl &&
            row.sourceDocument.title === review.source.title && row.sourceDocument.reportingPeriod === review.source.reportingPeriod &&
            (!review.source.checksum || row.sourceDocument.checksum === review.source.checksum) &&
            row.ingestionKey === reviewedIncomeKey(company.id, row.sourceDocumentId, column, reviewedValue(column))));
    if (!missing.length) return false;

    const observations = await matchReviewedColumns(company.id, missing);
    if (!observations.length) return false;
    await saveReviewedColumns(company, review, observations);
    return true;
}

/** Match both the amount and the reported period before enriching any provider row. */
async function matchReviewedColumns(companyId: string, columns: AnnualColumn[]): Promise<ReviewedObservation[]> {
    const stored = await listProviderNetIncomeForReview(companyId, columns.map(({ fiscalYear }) => fiscalYear));

    return columns.flatMap((column) => {
        const value = reviewedValue(column);
        const match = stored.some((row) => row.fiscalYear === column.fiscalYear &&
            row.periodLabel === column.providerPeriodLabel && row.value.eq(value) &&
            (row.periodType === 'UNKNOWN' || row.periodType === 'FY') &&
            (row.periodStart === null || financialDate(row.periodStart) === column.periodStart) &&
            (row.periodEnd === null || financialDate(row.periodEnd) === column.periodEnd) &&
            hasConsistentFinancialUnit(row.reportedUnit, row.currency, row.reportedValue, row.value));
        return match ? [{ column, value }] : [];
    });
}

/** Record the approved filing and its matched figures without altering provider or snapshot records. */
async function saveReviewedColumns(company: ReviewCompany, review: AnnualReview, observations: ReviewedObservation[]) {
    const { source } = review;
    const document = await registerDocument(company.ticker, { ...source, publishedAt: source.publishedAt?.toISOString() }, true);
    const drafts: FinancialMetricDraft[] = observations.map(({ column, value }) => ({
        metricCode: 'NET_INCOME', value, reportedValue: column.profitInNairaThousands, currency: 'NGN',
        reportedUnit: 'NGN thousand', fiscalYear: column.fiscalYear, periodType: 'FY', periodLabel: column.providerPeriodLabel,
        periodStart: new Date(column.periodStart), periodEnd: new Date(column.periodEnd),
        statementType: 'INCOME', statementBasis: 'CONSOLIDATED', periodBasis: 'STANDALONE', flowType: 'FLOW', cumulative: false,
        verificationStatus: 'VERIFIED', extractionOrigin: 'INDEPENDENT_PDF_EXTRACTION',
        providerCheckStatus: 'UNVERIFIED', consistencyStatus: 'NOT_CHECKED',
        consistencyNote: `Opening date confirmed on PDF page ${column.openingBalancePage}.`,
        sourcePageNumber: column.incomeStatementPage, sourceRow: reviewedAnnualProfitLabel,
        providerSourceUrl: null, sourceDocumentId: document.id, reportedAt: document.publishedAt,
        ingestionKey: reviewedIncomeKey(company.id, document.id, column, value)
    }));
    await saveMetrics(company.id, drafts);
    return { ticker: company.ticker, sourceDocumentId: document.id, fiscalYears: observations.map(({ column }) => column.fiscalYear) };
}

/** Convert the filing's thousands of naira to the stored base unit without floating-point rounding. */
function reviewedValue(column: AnnualColumn) {
    return new Prisma.Decimal(column.profitInNairaThousands + 'e3').toFixed();
}

/** Identify the exact filing edition, observation, and period proof that were saved. */
function reviewedIncomeKey(companyId: string, documentId: string, column: AnnualColumn, value: string) {
    return createHash('sha256').update(JSON.stringify([
        companyId, 'reviewed-annual-group-profit', documentId, column.fiscalYear, column.providerPeriodLabel,
        column.periodStart, column.periodEnd, value, column.incomeStatementPage, column.openingBalancePage
    ])).digest('hex');
}
