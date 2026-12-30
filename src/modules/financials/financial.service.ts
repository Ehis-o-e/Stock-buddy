import { createHash } from 'node:crypto';
import { isAppError, throwAppError } from '@app-core/errors';
import { appLogger } from '@app-core/logger';
import { readTickerngBatch, type FinancialProviderQuery } from '../../integrations/tickerng/tickerng-financials.schema';
import { findByTicker } from '../companies/company.repository';
import { statementType, type FinancialMetricDraft } from '../financial-normalization/financial-metric.schema';
import { normalizeFinancialBatch, tickerngRestatementNote, type ProcessedFinancialBatch } from '../financial-normalization/normalize-financial-batch';
import type { createSourceService } from '../sources/source.service';
import { listFiscalYearCoverage, listMetrics, listProviderPeriodRows, saveMetrics,
    type FinancialMetricRow, type FiscalYearCoverage } from './financial.repository';
import { initialFiscalWindow, type FiscalYearWindow } from './financial-period';
import { linkFinancialPeriods, loadFinancialPeriodReview, planFinancialPeriods, reviewedFinancialAliases } from './financial-period-review';
import type { FinancialQuery } from './financial.schema';
import { z } from 'zod';

type SourceService = ReturnType<typeof createSourceService>;
type FinancialLookup = (ticker: string, query: FinancialProviderQuery) => Promise<unknown>;
type StoredCompany = NonNullable<Awaited<ReturnType<typeof findByTicker>>>;

type FinancialServiceOptions = {
    sourceService: SourceService;
    lookup: FinancialLookup;
};

const cursorPosition = z.object({
    queryKey: z.string().length(64),
    offset: z.number().int().min(0).max(10_000),
    lastFiscalYear: z.number().int().min(1).max(9999).optional()
});
type FinancialCursor = z.infer<typeof cursorPosition>;
const partialHistoryRetryMs = 5 * 60_000;

/** Serve stored financials and coordinate TickerNG imports, evidence review, and idempotent writes. */
export function createFinancialService({ sourceService, lookup }: FinancialServiceOptions) {
    const pending = new Map<string, Promise<FinancialImportSummary>>();
    const historyCheckedUntil = new Map<string, number>();

    /** Return the latest five fiscal years by default or the exact requested period. A cursor only reads PostgreSQL. */
    async function get(ticker: string, query: FinancialQuery) {
        const company = await requireStoredCompany(ticker);
        const queryKey = makeQueryKey(query);
        const position = readCursor(query.cursor, queryKey);
        if (isInitialHistory(query)) return getInitialHistory(company, query, position);

        const { offset } = position;
        const local = await listMetrics(company.id, { ...query, offset });
        if (local.rows.length || query.cursor) return formatPage(local.rows, local.hasMore, queryKey, offset, query.limit);

        const summary = await importOnce(company, query, queryKey);
        const stored = await listMetrics(company.id, { ...query, offset });
        return { ...formatPage(stored.rows, stored.hasMore, queryKey, offset, query.limit), import: summary };
    }

    /** Fill gaps with a single unfiltered provider batch. Keep cached observations available on an upstream failure. */
    async function getInitialHistory(company: StoredCompany, query: FinancialQuery, position: FinancialCursor) {
        const coverage = await listFiscalYearCoverage(company.id, query);
        const window = initialFiscalWindow(coverage, position.lastFiscalYear);
        const key = JSON.stringify([company.id, position.queryKey]);
        const recentlyChecked = (historyCheckedUntil.get(key) ?? 0) > Date.now();
        if (query.cursor || (window && (recentlyChecked || hasFullHistory(query, window, coverage)))) {
            return initialHistoryPage(company.id, query, position, coverage);
        }

        let summary: FinancialImportSummary;
        try {
            summary = await importOnce(company, query, position.queryKey, coverage);
        } catch (error) {
            if (!window || !isAppError(error)) throw error;
            if (error.errorCode === 'FINANCIAL_DATA_NOT_FOUND') rememberHistoryCheck(key);
            else if (!error.errorCode.startsWith('FINANCIAL_PROVIDER_')) throw error;
            return { ...(await initialHistoryPage(company.id, query, position, coverage)), importError: error.errorCode };
        }
        const refreshed = await listFiscalYearCoverage(company.id, query);
        return { ...(await initialHistoryPage(company.id, query, position, refreshed)), import: summary };
    }

    /** Let concurrent first-page requests share one import regardless of their page size. */
    function importOnce(company: StoredCompany, query: FinancialQuery, queryKey: string, coverage?: FiscalYearCoverage) {
        const importKey = JSON.stringify([company.id, queryKey]);
        let work = pending.get(importKey);
        if (!work) {
            work = importForCompany(company, query, coverage).then((summary) => {
                if (coverage) rememberHistoryCheck(importKey);
                return summary;
            }).finally(() => pending.delete(importKey));
            pending.set(importKey, work);
        }
        return work;
    }

    /** Refresh on demand for trusted callers, even after a recent history check. */
    async function refresh(ticker: string, query: FinancialQuery) {
        const company = await requireStoredCompany(ticker);
        const queryKey = makeQueryKey(query);
        const position = readCursor(query.cursor, queryKey);
        if (isInitialHistory(query)) {
            const coverage = await listFiscalYearCoverage(company.id, query);
            const summary = await importOnce(company, query, queryKey, coverage);
            const refreshed = await listFiscalYearCoverage(company.id, query);
            return { ...(await initialHistoryPage(company.id, query, position, refreshed)), import: summary };
        }
        const summary = await importOnce(company, query, queryKey);
        const { offset } = position;
        const stored = await listMetrics(company.id, { ...query, offset });
        return { ...formatPage(stored.rows, stored.hasMore, queryKey, offset, query.limit), import: summary };
    }

    /** Avoid repeated upstream reads when an issuer has fewer years or statements available. */
    function rememberHistoryCheck(key: string) {
        if (historyCheckedUntil.size >= 500) historyCheckedUntil.clear();
        historyCheckedUntil.set(key, Date.now() + partialHistoryRetryMs);
    }

    /** Import a single provider batch, retaining the preceding fiscal year for opening balances. */
    async function importForCompany(company: StoredCompany, query: FinancialQuery, coverage?: FiscalYearCoverage) {
        const review = await loadFinancialPeriodReview(company.ticker);
        const providerQuery: FinancialProviderQuery = {
            statement: query.statement,
            scope: query.scope,
            period: query.period ?? (review || query.year === undefined ? undefined : String(query.year)),
            includeUnverified: true
        };
        const startedAt = performance.now();
        const payload = await lookup(company.ticker, providerQuery);
        const fetchedAt = performance.now();
        const batch = readTickerngBatch(payload, company.ticker, query.scope);
        const processed = normalizeFinancialBatch(batch, {
            companyId: company.id,
            selection: review ? { ...query, year: undefined } : query,
            reviewPeriods: !!review,
            reviewedAlias: review ? reviewedFinancialAliases(review) : undefined
        });
        const plan = review ? await planFinancialPeriods(review, processed.drafts) : null;
        const resolved = new Map(plan?.resolved.map((entry) => [entry.original.ingestionKey, entry]));
        const effective = (draft: FinancialMetricDraft) => resolved.get(draft.ingestionKey)?.draft ??
            (review ? { ...draft, periodType: 'UNKNOWN' as const } : draft);
        if (review && query.year !== undefined) {
            processed.drafts = processed.drafts.filter((draft) => effective(draft).fiscalYear === query.year);
        }
        if (coverage) {
            const window = initialFiscalWindow([...coverage, ...processed.drafts.map(effective)]);
            const importWindow = window && { ...window, firstYear: Math.max(1, window.firstYear - 1) };
            const recent = importWindow ? processed.drafts.filter((draft) => inFiscalWindow(effective(draft).fiscalYear, importWindow) ||
                (!!review && effective(draft).fiscalYear === null)) : review ? processed.drafts : [];
            processed.ignoredRows += processed.drafts.length - recent.length;
            processed.drafts = recent;
        }
        const selected = processed.drafts.flatMap((draft) => {
            const item = resolved.get(draft.ingestionKey);
            return item ? [item] : [];
        });
        if (review) summarizePeriodReview(processed, resolved);
        const summary = summarizeImport(processed);
        if (!processed.drafts.length) {
            if (summary.withheldRows) {
                return throwAppError('TickerNG returned no usable financial data', 'FINANCIAL_PROVIDER_INVALID_RESPONSE',
                    { details: summary });
            }
            return throwAppError('Financial data was not found', 'FINANCIAL_DATA_NOT_FOUND',
                summary.unknownLabelRows ? { details: summary } : undefined);
        }
        const processedAt = performance.now();
        const urls = [...new Set(processed.drafts.flatMap(({ providerSourceUrl }) => providerSourceUrl ? [providerSourceUrl] : []))];
        const references = await sourceService.resolveReferences(company, urls);
        const linked = processed.drafts.map((draft) => ({ ...draft,
            sourceDocumentId: draft.providerSourceUrl ? references.get(draft.providerSourceUrl) ?? null : null
        }));
        const linkedAt = performance.now();
        if (review) await saveReviewedPeriods(company.id, review, linked, selected);
        else await saveMetrics(company.id, linked);
        appLogger.info({
            ticker: company.ticker, provider: 'TICKERNG', providerRows: batch.rows.length,
            acceptedRows: summary.acceptedRows,
            withheldRows: summary.withheldRows, unknownLabelRows: summary.unknownLabelRows, fetchMs: Math.round(fetchedAt - startedAt),
            processingMs: Math.round(processedAt - fetchedAt), sourceLinkMs: Math.round(linkedAt - processedAt),
            saveMs: Math.round(performance.now() - linkedAt)
        }, 'FINANCIAL_IMPORT');
        return plan ? { ...summary, periodReview: { resolvedRows: selected.length,
            unresolvedRows: linked.length - selected.length, unreadableFilings: plan.unreadableFilings } } : summary;
    }

    return { get, refresh };
}

/** Resolve stored provider observations through the live import planner. Dry runs perform no database writes. */
export async function backfillFinancialPeriods(ticker: string, { apply = false, year }: { apply?: boolean; year?: number } = {}) {
    const company = await requireStoredCompany(ticker);
    const review = await loadFinancialPeriodReview(ticker);
    if (!review) throw new Error(`No approved fiscal-period review is configured for ${ticker}`);
    const originals = await listProviderPeriodRows(company.id, year);
    const plan = await planFinancialPeriods(review, originals);
    if (apply && originals.length) await saveReviewedPeriods(company.id, review, originals, plan.resolved);
    const periods: Record<string, number> = {};
    const metrics: Record<string, { resolved: number; unresolved: number }> = {};
    for (const { draft } of plan.resolved) {
        const label = `${draft.fiscalYear}:${draft.periodType}`;
        periods[label] = (periods[label] ?? 0) + 1;
        (metrics[draft.metricCode] ??= { resolved: 0, unresolved: 0 }).resolved++;
    }
    for (const draft of plan.unresolved) (metrics[draft.metricCode] ??= { resolved: 0, unresolved: 0 }).unresolved++;
    return { ticker, mode: apply ? 'APPLY' : 'DRY_RUN', originalRows: originals.length,
        resolvedRows: plan.resolved.length, PERIOD_UNCONFIRMED: plan.unresolved.length,
        unreadableFilings: plan.unreadableFilings, periods, metrics };
}

/** Keep raw observations and their resolved counterparts in the same metric write. */
async function saveReviewedPeriods(companyId: string, review: NonNullable<Awaited<ReturnType<typeof loadFinancialPeriodReview>>>,
    originals: FinancialMetricDraft[], selected: Awaited<ReturnType<typeof planFinancialPeriods>>['resolved']) {
    const resolved = await linkFinancialPeriods(companyId, review, selected);
    const selectedKeys = new Set(selected.map(({ original }) => original.ingestionKey));
    const raw = originals.map((original): FinancialMetricDraft => ({ ...original,
        periodReviewStatus: selectedKeys.has(original.ingestionKey) ? 'RESOLVED_ORIGINAL'
            : original.periodReviewStatus ?? 'UNCONFIRMED' }));
    await saveMetrics(companyId, [...raw, ...resolved]);
}

/** Replace missing-date diagnostics with the review outcome for retained provider rows. */
function summarizePeriodReview(processed: ProcessedFinancialBatch, resolved: ReadonlyMap<string, unknown>) {
    processed.issues = processed.issues.filter(({ code }) => code !== 'PERIOD_DATES_MISSING');
    for (const draft of processed.drafts) {
        if (!resolved.has(draft.ingestionKey)) processed.issues.push({
            rowIndex: processed.rowPositions.get(draft.ingestionKey)!, metricCode: draft.metricCode,
            code: 'PERIOD_UNCONFIRMED', withheld: false
        });
    }
}

type FinancialImportSummary = ReturnType<typeof summarizeImport>;

/** A request with an explicit year or period uses the original single-period lookup. */
function isInitialHistory(query: FinancialQuery) {
    return query.year === undefined && query.period === undefined;
}

/** Test a reported year against an inclusive window without inferring it from row order. */
function inFiscalWindow(year: number | null, window: FiscalYearWindow): year is number {
    return year !== null && year >= window.firstYear && year <= window.lastYear;
}

/** A cache hit requires the core dated inputs for every requested statement and comparison year. */
function hasFullHistory(query: FinancialQuery, window: FiscalYearWindow, coverage: FiscalYearCoverage) {
    const statements = query.statement === 'all' ? statementType.options.length : 1;
    const comparison = { ...window, firstYear: Math.max(1, window.firstYear - 1) };
    const expected = (comparison.lastYear - comparison.firstYear + 1) * statements;
    const covered = new Set(coverage.filter(({ fiscalYear, hasAnnualInputs }) =>
        inFiscalWindow(fiscalYear, comparison) && hasAnnualInputs)
        .map(({ fiscalYear, statementType }) => `${fiscalYear}:${statementType}`));
    return covered.size === expected;
}

/** Show fiscal coverage for the whole selected window independently of the page of metric rows. */
async function initialHistoryPage(companyId: string, query: FinancialQuery, position: FinancialCursor, coverage: FiscalYearCoverage) {
    const { queryKey, offset, lastFiscalYear } = position;
    const window = initialFiscalWindow(coverage, lastFiscalYear);
    if (!window) return { ...formatPage([], false, queryKey, offset, query.limit), history: null };
    const { rows, hasMore } = await listMetrics(companyId, { ...query, offset, window });
    const available = new Set(coverage.flatMap(({ fiscalYear }) => inFiscalWindow(fiscalYear, window) ? [fiscalYear] : []));
    const availableYears: number[] = [];
    const missingYears: number[] = [];
    for (let year = window.lastYear; year >= window.firstYear; year--) {
        (available.has(year) ? availableYears : missingYears).push(year);
    }
    const statementCount = query.statement === 'all' ? statementType.options.length : 1;
    const annualYears = availableYears.filter((year) => new Set(coverage.filter((row) =>
        row.fiscalYear === year && row.hasDatedAnnual).map((row) => row.statementType)).size === statementCount);
    return { ...formatPage(rows, hasMore, queryKey, offset, query.limit, window.lastYear),
        history: { ...window, availableYears, missingYears, annualYears,
            missingAnnualYears: availableYears.filter((year) => !annualYears.includes(year)).concat(missingYears).sort((a, b) => b - a) } };
}

/** Report batch-wide counts and a bounded sample of provider labels or unmapped date fields. */
function summarizeImport({ drafts, issues, ignoredRows, unknownLabelRows, duplicateRows }: ProcessedFinancialBatch) {
    const byCode = new Map<string, { code: string; count: number; providerCheckLabels: Set<string>; fieldNames: Set<string> }>();
    let withheldRows = 0;
    for (const issue of issues) {
        if (issue.withheld) withheldRows++;
        const group = byCode.get(issue.code) ?? {
            code: issue.code, count: 0, providerCheckLabels: new Set<string>(), fieldNames: new Set<string>()
        };
        group.count++;
        if (issue.providerCheckLabel && group.providerCheckLabels.size < 6) group.providerCheckLabels.add(issue.providerCheckLabel);
        for (const name of issue.fieldNames ?? []) {
            if (group.fieldNames.size < 6) group.fieldNames.add(name);
        }
        byCode.set(issue.code, group);
    }
    return {
        status: issues.length ? 'PARTIAL' as const : 'IMPORTED' as const,
        acceptedRows: drafts.length, withheldRows, ignoredRows, unknownLabelRows, duplicateRows,
        issues: [...byCode.values()].map(({ code, count, providerCheckLabels, fieldNames }) => ({
            code, count, ...(providerCheckLabels.size && { providerCheckLabels: [...providerCheckLabels] }),
            ...(fieldNames.size && { fieldNames: [...fieldNames] })
        }))
    };
}

/** Require a catalogue identity before reading or importing financial statements. */
async function requireStoredCompany(ticker: string): Promise<StoredCompany> {
    return await findByTicker(ticker) ?? throwAppError('Company not found', 'NOT_FOUND');
}

// Convert the public query into a cursor-bound identity.
function makeQueryKey(query: FinancialQuery) {
    return createHash('sha256').update(JSON.stringify([
        query.year, query.period, query.statement, query.scope
    ])).digest('hex');
}

// Decode only cursors produced for the same filter set.
function readCursor(cursor: string | undefined, queryKey: string): FinancialCursor {
    if (!cursor) return { queryKey, offset: 0 };
    try {
        const bytes = Buffer.from(cursor, 'base64url');
        if (bytes.toString('base64url') !== cursor) return throwAppError('Invalid financial cursor', 'VALIDATION_ERROR');
        const decoded = bytes.toString('utf8');
        const parsed = cursorPosition.safeParse(JSON.parse(decoded));
        if (parsed.success && parsed.data.queryKey === queryKey) return parsed.data;
    } catch {
        // The caller receives the same validation error for malformed and mismatched cursors.
    }
    return throwAppError('Invalid financial cursor', 'VALIDATION_ERROR');
}

// Serialize Decimal values without exposing Prisma or provider objects through the API.
function formatPage(rows: FinancialMetricRow[], hasMore: boolean, queryKey: string, offset: number, limit: number,
    lastFiscalYear?: number) {
    return {
        metrics: rows.map((row) => ({
            id: row.id,
            metricCode: row.metricCode,
            value: row.value.toFixed(),
            reportedValue: row.reportedValue.toFixed(),
            currency: row.currency,
            unitKind: row.unitKind,
            reportedUnit: row.reportedUnit,
            fiscalYear: row.fiscalYear,
            periodType: row.periodReviewStatus ? 'UNKNOWN' : row.periodType,
            periodLabel: row.periodLabel,
            periodStart: row.periodReviewStatus ? null : row.periodStart,
            periodEnd: row.periodReviewStatus ? null : row.periodEnd,
            ...(row.periodReviewStatus === 'UNCONFIRMED' && { periodStatus: 'PERIOD_UNCONFIRMED' }),
            statementType: row.statementType,
            statementBasis: row.statementBasis,
            periodBasis: row.periodBasis,
            flowType: row.flowType,
            cumulative: row.cumulative,
            verificationStatus: row.verificationStatus,
            extractionOrigin: row.extractionOrigin,
            ...(row.extractionOrigin === 'PROVIDER_SUPPLIED' && { dataProvider: row.dataProvider ?? 'TICKERNG' }),
            providerCheckStatus: row.providerCheckStatus,
            consistencyStatus: row.consistencyStatus,
            ...(row.consistencyNote === tickerngRestatementNote && { providerRestated: true }),
            sourceDocument: row.sourceDocument ? {
                id: row.sourceDocument.id,
                title: row.sourceDocument.title,
                sourceUrl: row.sourceDocument.sourceUrl,
                reportingPeriod: row.sourceDocument.reportingPeriod,
                pageNumber: row.sourcePageNumber
            } : null,
            providerSourceUrl: row.providerSourceUrl,
            ...(row.providerSourceUrl && !row.periodEvidence && row.sourcePageNumber !== null &&
                { providerPageNumber: row.sourcePageNumber }),
            restatesId: row.restatesId,
            reportedAt: row.reportedAt
        })),
        nextCursor: hasMore && offset + limit <= 10_000
            ? encodeCursor({ queryKey, offset: offset + limit, lastFiscalYear }) : null
    };
}

// Encode a bounded offset as an opaque cursor tied to the original filters.
function encodeCursor(position: FinancialCursor) {
    return Buffer.from(JSON.stringify(position)).toString('base64url');
}
