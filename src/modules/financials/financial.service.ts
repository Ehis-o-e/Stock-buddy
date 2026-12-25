import { createHash } from 'node:crypto';
import type { FinancialMetricCode } from '@prisma/client';
import { isAppError, throwAppError } from '@app-core/errors';
import { appLogger } from '@app-core/logger';
import { findByTicker } from '../companies/company.repository';
import type { createSourceService } from '../sources/source.service';
import { applyBundledAnnualIncomeReview, reviewedAnnualProfitLabel } from './annual-income-review';
import { normalizeLineItem } from './financial-dictionary';
import { listFiscalYearCoverage, listMetrics, readAnnualCandidates, saveMetrics,
    type AnnualCandidate, type FinancialMetricRow, type FiscalYearCoverage } from './financial.repository';
import { financialDate, initialFiscalWindow, type FiscalYearWindow } from './financial-period';
import { matchesBatchTicker, processFinancialBatch,
    safeFinancialSourceUrl, tickerngRestatementNote, type ProcessedFinancialBatch } from './financial-normalization';
import { hasConsistentFinancialUnit } from './financial-units';
import {
    statementType,
    tickerngFinancialResponse,
    type FinancialProviderQuery,
    type FinancialQuery,
    type HistoricalConcept,
    type HistoricalFact,
    type HistoryOptions,
    type HistoryRead
} from './financial.schema';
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

const incomeDefinitions = new Map<FinancialMetricCode, HistoricalConcept>([
    ['REVENUE', 'REVENUE'], ['GROSS_PROFIT', 'GROSS_PROFIT'], ['EBITDA', 'EBITDA'],
    ['BASIC_EPS', 'BASIC_EPS'], ['DILUTED_EPS', 'DILUTED_EPS'],
    ['PROFIT_ATTRIBUTABLE_TO_ORDINARY', 'ORDINARY_NET_INCOME']
]);
const balanceDefinitions = new Map<FinancialMetricCode, HistoricalConcept>([
    ['TOTAL_ASSETS', 'TOTAL_ASSETS'], ['ORDINARY_EQUITY', 'ORDINARY_EQUITY']
]);
const annualCodes: FinancialMetricCode[] = [...incomeDefinitions.keys(), ...balanceDefinitions.keys(),
    'NET_INCOME', 'TOTAL_LIABILITIES', 'OPERATING_CASH_FLOW'];
const totalIncomeLabels = new Set([
    'total_profit_for_the_year', 'total_loss_for_the_year', 'total_profit_loss_for_the_year',
    'total_profit_or_loss_for_the_year', 'net_income_including_non_controlling_interests'
]);

// Coordinate stored reads, provider retrieval, normalization, and idempotent persistence.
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

    /** Return stored annual facts, applying reviewed filing evidence for consolidated requests when available. */
    async function readHistory(company: Pick<StoredCompany, 'id' | 'ticker'>, options: HistoryOptions): Promise<HistoryRead> {
        let history = await readAnnualCandidates(company.id, options, annualCodes);
        if (options.basis === 'CONSOLIDATED' && !history.truncated) {
            const firstYear = history.anchorStatus === 'CONFIRMED' && history.anchorYear !== null
                ? history.anchorYear - options.years : undefined;
            if (await applyBundledAnnualIncomeReview(company, history.rows, firstYear)) {
                history = await readAnnualCandidates(company.id, options, annualCodes);
            }
        }
        const { rows, ...coverage } = history;
        return { ...coverage, facts: rows.map(formatHistoricalFact) };
    }

    /** Import a single provider batch. For the initial view retain only observations within the five-year window. */
    async function importForCompany(company: StoredCompany, query: FinancialQuery, coverage?: FiscalYearCoverage) {
        const providerQuery: FinancialProviderQuery = {
            statement: query.statement,
            scope: query.scope,
            period: query.period ?? (query.year === undefined ? undefined : String(query.year)),
            includeUnverified: true
        };
        const startedAt = performance.now();
        const payload = await lookup(company.ticker, providerQuery);
        const fetchedAt = performance.now();
        const parsed = tickerngFinancialResponse.safeParse(payload);
        if (!parsed.success || !matchesBatchTicker(parsed.data, company.ticker) ||
            (parsed.data.scope && parsed.data.scope !== query.scope)) {
            return throwAppError('TickerNG returned invalid financial data', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
        }

        const processed = processFinancialBatch(company.id, query, parsed.data);
        if (coverage) {
            const window = initialFiscalWindow([...coverage, ...processed.drafts]);
            const recent = window ? processed.drafts.filter(({ fiscalYear }) => inFiscalWindow(fiscalYear, window)) : [];
            processed.ignoredRows += processed.drafts.length - recent.length;
            processed.drafts = recent;
        }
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
        await saveMetrics(company.id, linked);
        appLogger.info({
            ticker: company.ticker, providerRows: parsed.data.rows.length, acceptedRows: summary.acceptedRows,
            withheldRows: summary.withheldRows, unknownLabelRows: summary.unknownLabelRows, fetchMs: Math.round(fetchedAt - startedAt),
            processingMs: Math.round(processedAt - fetchedAt), sourceLinkMs: Math.round(linkedAt - processedAt),
            saveMs: Math.round(performance.now() - linkedAt)
        }, 'FINANCIAL_IMPORT');
        return summary;
    }

    return { get, refresh, readHistory };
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

/** Treat each requested statement as covered only when a year has an annual or unclassified observation for it. */
function hasFullHistory(query: FinancialQuery, window: FiscalYearWindow, coverage: FiscalYearCoverage) {
    const statements = query.statement === 'all' ? statementType.options.length : 1;
    const expected = (window.lastYear - window.firstYear + 1) * statements;
    const covered = new Set(coverage.filter(({ fiscalYear, periodType }) =>
        inFiscalWindow(fiscalYear, window) && (periodType === 'FY' || periodType === 'UNKNOWN'))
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
    return { ...formatPage(rows, hasMore, queryKey, offset, query.limit, window.lastYear),
        history: { ...window, availableYears, missingYears } };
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

/** Project exact amounts and safe source metadata without exposing provider row text. */
function formatHistoricalFact(row: AnnualCandidate): HistoricalFact {
    const document = row.sourceDocument?.companyId === row.companyId ? row.sourceDocument : null;
    const originalUrl = safeFinancialSourceUrl(document?.sourceUrl ?? null);
    const providerUrl = safeFinancialSourceUrl(row.providerSourceUrl);
    const providerSupplied = row.extractionOrigin === 'PROVIDER_SUPPLIED';
    const reviewedAnnualIncome = document !== null && row.metricCode === 'NET_INCOME' && row.periodType === 'FY' &&
        row.statementBasis === 'CONSOLIDATED' && row.verificationStatus === 'VERIFIED' &&
        row.extractionOrigin === 'INDEPENDENT_PDF_EXTRACTION' && row.sourceRow === reviewedAnnualProfitLabel;
    return {
        id: row.id, companyId: row.companyId, metricCode: row.metricCode,
        definition: reviewedAnnualIncome ? 'TOTAL_NET_INCOME' : historicalDefinition(row),
        value: row.value.toFixed(), reportedValue: row.reportedValue.toFixed(), reportedUnit: row.reportedUnit,
        currency: row.currency,
        unit: hasConsistentFinancialUnit(row.reportedUnit, row.currency, row.reportedValue, row.value, row.unitKind)
            ? row.unitKind : null,
        fiscalYear: row.fiscalYear!, periodLabel: row.periodLabel,
        periodStart: financialDate(row.periodStart), periodEnd: financialDate(row.periodEnd),
        statementType: row.statementType, statementBasis: row.statementBasis, periodBasis: row.periodBasis,
        flowType: row.flowType, scopeEvidence: reviewedAnnualIncome ? 'SOURCE_CONFIRMED' : 'STORED_TAG',
        shareBasis: null, verificationStatus: row.verificationStatus,
        ...(reviewedAnnualIncome && row.consistencyNote && { verificationNote: row.consistencyNote }),
        extractionOrigin: row.extractionOrigin, providerCheckStatus: row.providerCheckStatus,
        consistencyStatus: row.consistencyStatus, restatesId: row.restatesId, confirmedSupersedesId: null,
        source: {
            documentId: document?.id ?? null, checksum: document?.checksum ?? null, revision: document?.revision ?? null,
            originalUrl, providerUrl, provider: providerSupplied ? 'TICKERNG' : null,
            page: row.sourcePageNumber && row.sourcePageNumber > 0 ? {
                number: row.sourcePageNumber, kind: providerSupplied ? 'PROVIDER_UNSPECIFIED' : 'PDF_POSITION'
            } : null,
            linkage: document && originalUrl && originalUrl === providerUrl ? 'STORED_URL_MATCH'
                : document ? 'STORED_DOCUMENT_REFERENCE' : providerUrl ? 'PROVIDER_CITATION_ONLY' : 'NONE'
        }
    };
}

/** Supply the formula's accounting definition only when the stored observation establishes it. */
function historicalDefinition(row: AnnualCandidate): HistoricalFact['definition'] {
    if (row.statementType === 'BALANCE' && row.flowType === 'STOCK') {
        return balanceDefinitions.get(row.metricCode) ?? null;
    }
    if (row.statementType !== 'INCOME' || row.flowType !== 'FLOW') return null;
    if (row.metricCode === 'NET_INCOME') {
        const explicitTotal = [row.sourceRow, row.reportedLabel].some((label) =>
            label && totalIncomeLabels.has(normalizeLineItem(label)));
        return explicitTotal ? 'TOTAL_NET_INCOME' : null;
    }
    return incomeDefinitions.get(row.metricCode) ?? null;
}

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
            periodType: row.periodType,
            periodLabel: row.periodLabel,
            periodStart: row.periodStart,
            periodEnd: row.periodEnd,
            statementType: row.statementType,
            statementBasis: row.statementBasis,
            periodBasis: row.periodBasis,
            flowType: row.flowType,
            cumulative: row.cumulative,
            verificationStatus: row.verificationStatus,
            extractionOrigin: row.extractionOrigin,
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
