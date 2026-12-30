import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TickerngFinancialLine } from '../../integrations/tickerng/tickerng-financials.schema';
import { normalizeLineItem, printedFinancialLabel } from '../financial-normalization/financial-dictionary';
import type { FinancialMetricDraft, FinancialPeriodEvidence } from '../financial-normalization/financial-metric.schema';
import { saveDocuments } from '../sources/source.repository';
import { parsePeriodLabel, resolveFlowPeriod, type PeriodLabel } from './financial-period-label';
import { periodReview, type PeriodReview, type ReviewedCalendar } from './financial-period-review.schema';
import { financialDate, previousFinancialDate } from './financial-period';
import { matchStatementCells, readStatementPages } from './financial-statement-pdf';

type Review = { data: PeriodReview; directory: string };
type Period = Pick<FinancialMetricDraft, 'fiscalYear' | 'periodType' | 'periodBasis' | 'cumulative'> & {
    start: string | null; end: string; calendar: ReviewedCalendar;
};
type Resolution = { original: FinancialMetricDraft; draft: FinancialMetricDraft; document: string };

/** Load an issuer's audited calendar and approved statement layouts. A missing file means no review is configured. */
export async function loadFinancialPeriodReview(ticker: string, directory = process.env.FINANCIAL_PERIOD_REVIEW_DIR): Promise<Review | null> {
    if (!directory) return null;
    let input: string;
    try {
        input = await readFile(join(directory, `${ticker}.json`), 'utf8');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
    const data = periodReview.parse(JSON.parse(input));
    if (data.ticker !== ticker) throw new Error('The period review identifies a different issuer');
    return { data, directory };
}

/** Plan period resolutions without writes. The approved PDF is read at most once per filing per batch. */
export async function planFinancialPeriods(review: Review, rows: FinancialMetricDraft[]) {
    const { data, directory } = review;
    const documents = indexReviewedDocuments(data);
    const pdfs = new Map<string, ReturnType<typeof readStatementPages>>();
    const unreadable = new Set<string>();
    const resolved: Resolution[] = [];
    const unresolved: FinancialMetricDraft[] = [];
    for (const original of rows) {
        const documentKey = original.providerSourceUrl && documents.get(original.providerSourceUrl);
        const document = documentKey ? data.documents[documentKey] : null;
        const hint = original.sourcePageNumber;
        const page = hint && document && physicalPage(document, hint);
        if (!documentKey || !document || !page || page > document.pageCount) {
            unresolved.push(original);
            continue;
        }

        const label = parsePeriodLabel(original.periodLabel);
        const contextualMetric = document.statements.some((statement) => statement.page === page && (
            (original.metricCode === 'PROFIT_ATTRIBUTABLE_TO_OWNERS' && !!statement.parentProfit) ||
            ((original.metricCode === 'BASIC_EPS' || original.metricCode === 'DILUTED_EPS') && !!statement.earningsPerShare)
        ));
        let result = contextualMetric ? null : resolveLabel(original, label, data.calendars);
        const explicitDates = original.periodEnd && (original.flowType === 'STOCK' || original.periodStart);
        let method: FinancialPeriodEvidence['method'] = explicitDates ? 'PROVIDER_DATES' : 'PROVIDER_LABEL';
        const wantsAccounting = result?.periodType === 'FY' && accountingNoteKind.has(original.metricCode) &&
            data.accounting?.some((entry) => entry.end === result?.end && entry.basis === original.statementBasis);
        if ((!result || wantsAccounting) && document.file && document.statements.length) {
            let reading = pdfs.get(documentKey);
            if (!reading) {
                reading = readStatementPages(join(directory, document.file), document).catch(() => {
                    unreadable.add(documentKey);
                    return [];
                });
                pdfs.set(documentKey, reading);
            }
            const cells = matchStatementCells(original, await reading).filter(({ start, end }) =>
                supportsDates(original, label, start, end));
            const cell = cells.find((cell) => cell.page === page);
            if (cell && cells.every(({ start, end }) => start === cell.start && end === cell.end)) {
                result = classifyPeriod(cell.start, cell.end, data.calendars);
                method = 'FILING_CELL';
            }
        }

        if (!result) {
            unresolved.push(original);
            continue;
        }
        const { start, end, calendar, ...period } = result;
        const { legacyIngestionKey: _legacy, ...provider } = original;
        const accounting = method === 'FILING_CELL' && period.periodType === 'FY'
            ? describeAccounting(data, end, original) : undefined;
        const periodEvidence = { method, originalKey: original.ingestionKey, calendar: describeCalendar(data, calendar),
            ...(accounting && { accounting }) };
        const ingestionKey = createHash('sha256').update(JSON.stringify([
            'financial-period', document.metadata.checksum, page, start, end, period, periodEvidence
        ])).digest('hex');
        resolved.push({ original, document: documentKey, draft: { ...provider, ...period, periodEvidence,
            ingestionKey, periodReviewStatus: undefined, periodStart: start ? new Date(start) : null,
            periodEnd: new Date(end), sourcePageNumber: page, sourceDocumentId: null } });
    }
    return { resolved, unresolved, unreadableFilings: unreadable.size };
}

/** Resolve short labels only within reviewed EPS or parent profit sections of the cited page. */
export function reviewedFinancialAliases(review: Review) {
    const documents = indexReviewedDocuments(review.data);
    return (line: TickerngFinancialLine) => {
        if (line.statement !== 'income' || !line.source?.page) return undefined;
        const url = line.source.url ?? line.source.href ?? line.source.sourceUrl ?? line.sourceUrl;
        const key = url && documents.get(url);
        if (!key) return undefined;
        const document = review.data.documents[key];
        const page = physicalPage(document, line.source.page);
        const label = normalizeLineItem(printedFinancialLabel(line.source.row ?? line.source.rowText ?? line.lineItem));
        const sections = document.statements.filter((statement) => statement.page === page);
        if ((label === 'basic' || label === 'diluted') && sections.filter((statement) => statement.earningsPerShare).length === 1) {
            return label === 'basic' ? 'Basic earnings per share' : 'Diluted earnings per share';
        }
        const matches = sections.filter((statement) => statement.parentProfit && normalizeLineItem(statement.parentProfit.label) === label);
        return matches.length === 1 ? 'Profit attributable to owners of the parent' : undefined;
    };
}

/** A provider citation shared by distinct reviewed editions is ambiguous. */
function indexReviewedDocuments(review: PeriodReview) {
    const documents = new Map<string, string | null>();
    for (const [key, document] of Object.entries(review.documents)) {
        for (const url of new Set([document.metadata.sourceUrl, ...document.providerUrls])) {
            documents.set(url, documents.has(url) ? null : key);
        }
    }
    return documents;
}

/** Translate an approved publisher or provider page convention into a physical PDF page. */
function physicalPage(document: PeriodReview['documents'][string], hint: number) {
    return document.providerPages[String(hint)] ?? (document.providerPagesArePdfPositions ? hint : null);
}

/** Register only source versions used by this plan and link the resolved records before saving them. */
export async function linkFinancialPeriods(companyId: string, review: Review, resolved: Resolution[]) {
    const keys = [...new Set(resolved.map(({ document }) => document))];
    if (!keys.length) return [];
    const records = keys.map((key) => review.data.documents[key].metadata);
    const documents = await saveDocuments(companyId, 'OPERATOR_SUPPLIED', records);
    return resolved.map(({ draft, document }) => {
        const { sourceUrl, checksum } = review.data.documents[document].metadata;
        const match = documents.find((version) => version.sourceUrl === sourceUrl && version.checksum === checksum);
        if (!match) throw new Error('The reviewed source version could not be registered');
        return { ...draft, sourceDocumentId: match.id };
    });
}

/** Resolve explicit input first. Partial labels require the PDF cell path unless the dates are supplied separately. */
function resolveLabel(row: FinancialMetricDraft, label: PeriodLabel, calendars: ReviewedCalendar[]): Period | null {
    const end = financialDate(row.periodEnd) ?? (label.precision === 'DAY' ? label.end : null);
    if (!end) return null;
    if (row.flowType === 'STOCK' || row.periodStart) {
        const start = row.flowType === 'STOCK' ? null : financialDate(row.periodStart);
        return supportsDates(row, label, start, end) ? classifyPeriod(start, end, calendars) : null;
    }

    const calendar = calendars.find((calendar) => calendar.start <= end && end <= calendar.end);
    if (!calendar || !label.months) return null;
    const direct = resolveFlowPeriod({ ...label, precision: 'DAY', end }, calendar);
    const start = direct?.start ?? subtractMonthsFromClose(end, label.months);
    return start && supportsDates(row, label, start, end) ? classifyPeriod(start, end, calendars) : null;
}

/** A duration applies only to complete calendar months with a known month-end. */
function subtractMonthsFromClose(end: string, months: number) {
    const next = new Date(end);
    next.setUTCDate(next.getUTCDate() + 1);
    if (next.getUTCDate() !== 1 || months < 1) return null;
    next.setUTCMonth(next.getUTCMonth() - months);
    return financialDate(next);
}

/** Treat the label and any explicit provider dates as constraints on a candidate PDF column. */
function supportsDates(row: FinancialMetricDraft, label: PeriodLabel, start: string | null, end: string) {
    if (row.periodEnd && financialDate(row.periodEnd) !== end) return false;
    if (row.flowType === 'FLOW' && row.periodStart && financialDate(row.periodStart) !== start) return false;
    if (label.precision !== 'UNKNOWN' && !end.startsWith(label.end)) return false;
    return !label.months || !start || subtractMonthsFromClose(end, label.months) === start;
}

/** A reviewed transition may have exact dates and an interim quarter, but cannot become a full-year flow. */
function classifyPeriod(start: string | null, end: string, calendars: ReviewedCalendar[]): Period | null {
    const calendar = calendars.find((calendar) => calendar.start <= (start ?? end) && end <= calendar.end);
    if (!calendar || (start !== null && start > end)) return null;
    const fiscalYear = calendar.fiscalYear;
    if (end === calendar.end && (start === null || (calendar.kind === 'ANNUAL' && start === calendar.start))) {
        return { start, end, calendar, fiscalYear, periodType: 'FY', periodBasis: start ? 'STANDALONE' : 'UNKNOWN', cumulative: start ? false : null };
    }

    const quarter = calendarQuarter(calendar.start, end);
    const standalone = start !== null && subtractMonthsFromClose(end, 3) === start;
    const yearToDate = start === calendar.start && quarter > 1 && quarter < 4;
    const periodType = quarter && (start === null || standalone || yearToDate)
        ? yearToDate && quarter === 2 ? 'H1' : quarterTypes[quarter - 1] : 'UNKNOWN';
    return { start, end, calendar, fiscalYear, periodType, periodBasis: standalone ? 'STANDALONE' : yearToDate ? 'YEAR_TO_DATE' : 'UNKNOWN',
        cumulative: standalone ? false : yearToDate ? true : null };
}

const quarterTypes = ['Q1', 'Q2', 'Q3', 'Q4'] as const;

/** Find the fiscal quarter within the first twelve months of the recorded fiscal calendar. */
function calendarQuarter(start: string, end: string) {
    if (!start.endsWith('-01')) return 0;
    const boundary = new Date(start);
    for (let quarter = 1; quarter <= 4; quarter++) {
        boundary.setUTCMonth(boundary.getUTCMonth() + 3);
        if (previousFinancialDate(financialDate(boundary)!) === end) return quarter;
    }
    return 0;
}

/** Copy the reviewed calendar boundaries and their citations so later evidence revisions keep older facts traceable. */
function describeCalendar(review: PeriodReview, { start, end, kind, opening, closing }: ReviewedCalendar) {
    return { start, end, kind, opening: describeCitation(review, opening), closing: describeCitation(review, closing),
        ...(opening.kind === 'PREVIOUS_CLOSE' && { continuity: describeCitation(review, opening.continuity) }) };
}

const accountingNoteKind = new Map<FinancialMetricDraft['metricCode'], 'EPS' | 'EQUITY' | 'EARNINGS'>([
    ['BASIC_EPS', 'EPS'], ['DILUTED_EPS', 'EPS'], ['TOTAL_EQUITY', 'EQUITY'], ['EQUITY_ATTRIBUTABLE_TO_OWNERS', 'EQUITY'],
    ['PROFIT_ATTRIBUTABLE_TO_OWNERS', 'EARNINGS']
]);

/** Freeze the accounting note that qualifies the matched statement amount. */
function describeAccounting(review: PeriodReview, end: string, row: FinancialMetricDraft) {
    const kind = accountingNoteKind.get(row.metricCode);
    if (!kind) return undefined;
    const entry = review.accounting?.find((proof) => proof.end === end && proof.basis === row.statementBasis);
    if (!entry) return undefined;
    const { earningsPerShare, nonOrdinaryEquity, nonOrdinaryEarnings, absentNonControllingEquity } = entry;
    if (kind === 'EPS' && earningsPerShare) {
        return { earningsPerShare: { ...earningsPerShare, source: describeCitation(review, earningsPerShare.source) } };
    }
    if (kind === 'EQUITY' && nonOrdinaryEquity) {
        return { nonOrdinaryEquity: { ...nonOrdinaryEquity, source: describeCitation(review, nonOrdinaryEquity.source) },
            ...(absentNonControllingEquity && { absentNonControllingEquity: describeCitation(review, absentNonControllingEquity) }) };
    }
    if (kind === 'EARNINGS' && nonOrdinaryEarnings) {
        return { nonOrdinaryEarnings: { ...nonOrdinaryEarnings, source: describeCitation(review, nonOrdinaryEarnings.source) } };
    }
    return undefined;
}

/** Convert one reviewed page into a source reference tied to the original bytes. */
function describeCitation(review: PeriodReview, { document, page }: { document: string; page: number }) {
    const { checksum, sourceUrl } = review.documents[document].metadata;
    return { checksum, originalUrl: sourceUrl, page };
}
