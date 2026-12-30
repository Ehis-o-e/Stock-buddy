import { z } from 'zod';
import { checksumSchema, sourceRecord } from '../sources/source.schema';
import { tickerSchema } from '../companies/company.schema';
import { isFullFiscalYear, previousFinancialDate } from './financial-period';
import { statementBasis, statementType } from '../financial-normalization/financial-metric.schema';

const date = z.iso.date();
const key = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const page = z.number().int().min(1).max(1000);
const printedText = z.string().trim().min(1).max(250);
const citation = z.strictObject({ document: key, page });
const region = z.strictObject({ bottom: z.number().nonnegative(), top: z.number().positive() })
    .refine(({ bottom, top }) => bottom < top);

const deduction = z.strictObject({ amount: z.string().regex(/^\d{1,45}(?:\.\d{1,20})?$/),
    currency: z.string().regex(/^[A-Z]{3}$/), source: citation });

/** Exact year-end and reporting scope of independently reviewed accounting notes. */
const accountingReview = z.strictObject({
    end: date, basis: statementBasis,
    earningsPerShare: z.strictObject({ basisKey: printedText, source: citation }).optional(),
    nonOrdinaryEquity: deduction.optional(),
    nonOrdinaryEarnings: deduction.optional(),
    absentNonControllingEquity: citation.optional()
});

const calendar = z.strictObject({
    fiscalYear: z.number().int().min(1).max(9999),
    kind: z.enum(['ANNUAL', 'TRANSITION']),
    start: date,
    end: date,
    opening: z.discriminatedUnion('kind', [
        citation.extend({ kind: z.literal('OPENING_DATE') }),
        citation.extend({ kind: z.literal('PREVIOUS_CLOSE'), close: date, continuity: citation })
    ]),
    closing: citation
}).refine(({ start, end, kind, opening }) => start <= end &&
    (kind === 'TRANSITION' || isFullFiscalYear(start, end)) &&
    (opening.kind === 'OPENING_DATE' || previousFinancialDate(start) === opening.close),
{ message: 'Fiscal bounds must agree with the reviewed opening evidence and period kind' });

const column = z.strictObject({
    heading: printedText,
    scopeHeading: printedText,
    basis: statementBasis,
    start: date.nullable(),
    end: date,
    // PDF points from the left edge of the page. Leave room for the entire printed amount.
    left: z.number().nonnegative(),
    right: z.number().positive()
}).refine(({ left, right, start, end }) => left < right && (!start || start <= end));

const statementPage = z.strictObject({
    page,
    heading: printedText,
    unitHeading: printedText,
    unit: printedText,
    statement: statementType,
    // Optional vertical band in PDF points from the bottom edge for pages with several tables.
    region: region.optional(),
    // Short Basic and Diluted labels only match in the reviewed earnings-per-share block.
    earningsPerShare: z.strictObject({ heading: printedText, unitHeading: printedText, unit: printedText, region }).optional(),
    parentProfit: z.strictObject({ heading: printedText, label: printedText, region }).optional(),
    columns: z.array(column).min(1).max(20)
}).refine(({ statement, columns, earningsPerShare, parentProfit }) => (!(earningsPerShare || parentProfit) || statement === 'INCOME') &&
    columns.every((column) => (column.start === null) === (statement === 'BALANCE')) &&
    columns.every((column, index) => columns.slice(index + 1).every((other) =>
        column.right <= other.left || other.right <= column.left)),
{ message: 'Each column needs appropriate dates and an exclusive horizontal range' });

const reviewedDocument = z.strictObject({
    metadata: sourceRecord.extend({ checksum: checksumSchema }),
    pageCount: page,
    providerUrls: z.array(sourceRecord.shape.sourceUrl).max(20).default([]),
    providerPagesArePdfPositions: z.boolean().default(false),
    // A reviewed mapping from the provider's hint to the physical page in these exact bytes.
    providerPages: z.record(z.string().regex(/^[1-9]\d{0,3}$/), page).default({}),
    // An approved PDF in the same directory as the manifest.
    file: z.string().regex(/^[A-Za-z0-9_-]+\.pdf$/).optional(),
    statements: z.array(statementPage).max(1000).default([])
}).refine(({ statements, file, pageCount, providerPages }) => (!statements.length || !!file) &&
    statements.every(({ page, region }, index) => page <= pageCount && statements.slice(index + 1).every((other) =>
        page !== other.page || (region && other.region && (region.top <= other.region.bottom || other.region.top <= region.bottom)))) &&
    Object.values(providerPages).every((page) => page <= pageCount),
{ message: 'Approved statement pages must exist, and tables on the same page need distinct vertical bands' });

/** Reviewed issuer dates and statement layouts tied to immutable PDF checksums and one-based physical pages. */
export const periodReview = z.strictObject({
    ticker: tickerSchema,
    documents: z.record(key, reviewedDocument),
    calendars: z.array(calendar).min(1).max(100),
    accounting: z.array(accountingReview).max(200).optional()
}).refine(({ calendars, documents, accounting = [] }) => {
    const ordered = [...calendars].sort((left, right) => left.start.localeCompare(right.start));
    const validCitation = ({ document, page }: z.infer<typeof citation>) =>
        documents[document]?.metadata.documentType === 'annual' && page <= documents[document].pageCount;
    const keys = new Set(accounting.map(({ end, basis }) => `${end}:${basis}`));
    return keys.size === accounting.length && accounting.every(({ end, earningsPerShare, nonOrdinaryEquity,
        nonOrdinaryEarnings, absentNonControllingEquity }) => calendars.some((calendar) => calendar.kind === 'ANNUAL' && calendar.end === end) &&
        [earningsPerShare?.source, nonOrdinaryEquity?.source, nonOrdinaryEarnings?.source, absentNonControllingEquity].every(
            (item) => !item || validCitation(item))) && ordered.every(({ start, opening, closing }, index) => {
        const citations = [opening, closing, ...(opening.kind === 'PREVIOUS_CLOSE' ? [opening.continuity] : [])];
        return (!index || ordered[index - 1].end < start) && citations.every(validCitation);
    });
}, { message: 'Fiscal periods must be distinct and each boundary must cite an audited annual filing' });

export type PeriodReview = z.infer<typeof periodReview>;
export type ReviewedCalendar = PeriodReview['calendars'][number];
export type ReviewedDocument = PeriodReview['documents'][string];
export type ReviewedStatementPage = ReviewedDocument['statements'][number];
