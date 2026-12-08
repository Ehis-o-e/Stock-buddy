import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { isAppError, throwAppError } from '@app-core/errors';
import { findByTicker } from '../companies/company.repository';
import type { createSourceService } from '../sources/source.service';
import { listMetrics, saveMetrics, type FinancialMetricRow } from './financial.repository';
import {
    tickerngFinancialResponse,
    type FinancialMetricCode,
    type FinancialMetricDraft,
    type FinancialPeriodType,
    type FinancialProviderQuery,
    type FinancialQuery,
    type FinancialStatementType,
    type FinancialFlowType,
    type ProviderCheckStatus,
    type TickerngFinancialLine
} from './financial.schema';
import { z } from 'zod';

type SourceService = ReturnType<typeof createSourceService>;
type FinancialLookup = (ticker: string, query: FinancialProviderQuery) => Promise<unknown>;
type StoredCompany = NonNullable<Awaited<ReturnType<typeof findByTicker>>>;
type SourceDocument = Awaited<ReturnType<SourceService['list']>>['documents'][number];

type FinancialServiceOptions = {
    sourceService: SourceService;
    lookup: FinancialLookup;
};

const metricNames: Readonly<Record<string, FinancialMetricCode>> = {
    revenue: 'REVENUE',
    turnover: 'REVENUE',
    net_income: 'NET_INCOME',
    profit_after_tax: 'NET_INCOME',
    profit_for_the_period: 'NET_INCOME',
    profit_for_the_year: 'NET_INCOME',
    profit_loss_for_the_period: 'NET_INCOME',
    profit_loss_for_the_year: 'NET_INCOME',
    total_assets: 'TOTAL_ASSETS',
    total_liabilities: 'TOTAL_LIABILITIES',
    operating_cash_flow: 'OPERATING_CASH_FLOW',
    net_cash_from_operating_activities: 'OPERATING_CASH_FLOW',
    net_cash_flows_generated_from_operating_activities: 'OPERATING_CASH_FLOW',
    net_cash_generated_from_operating_activities: 'OPERATING_CASH_FLOW'
};

const cursorPosition = z.object({
    queryKey: z.string().length(64),
    offset: z.number().int().min(0).max(10_000)
});

// Coordinate stored reads, provider retrieval, normalization, and idempotent persistence.
export function createFinancialService({ sourceService, lookup }: FinancialServiceOptions) {
    const pending = new Map<string, Promise<FinancialMetricRow[]>>();

    // Return stored metrics first and share one provider import among concurrent misses.
    async function get(ticker: string, query: FinancialQuery) {
        const company = await requireStoredCompany(ticker);
        const queryKey = makeQueryKey(query);
        const offset = readCursor(query.cursor, queryKey);
        const local = await listMetrics(company.id, { ...query, offset });
        if (local.rows.length || query.cursor) return formatPage(local.rows, local.hasMore, queryKey, offset, query.limit);

        const importKey = JSON.stringify([company.id, queryKey]);
        const active = pending.get(importKey);
        if (active) {
            await active;
        } else {
            const work = importForCompany(company, query).finally(() => pending.delete(importKey));
            pending.set(importKey, work);
            await work;
        }

        const stored = await listMetrics(company.id, { ...query, offset });
        return formatPage(stored.rows, stored.hasMore, queryKey, offset, query.limit);
    }

    // Refresh one company explicitly for trusted callers without doing network work in a transaction.
    async function refresh(ticker: string, query: FinancialQuery) {
        const company = await requireStoredCompany(ticker);
        await importForCompany(company, query);
        const queryKey = makeQueryKey(query);
        const offset = readCursor(query.cursor, queryKey);
        const stored = await listMetrics(company.id, { ...query, offset });
        return formatPage(stored.rows, stored.hasMore, queryKey, offset, query.limit);
    }

    // Retrieve, validate, normalize, link, and persist one provider response.
    async function importForCompany(company: StoredCompany, query: FinancialQuery) {
        const providerQuery: FinancialProviderQuery = {
            statement: query.statement,
            scope: query.scope,
            period: query.period ?? (query.year === undefined ? undefined : String(query.year)),
            includeUnverified: true
        };
        const parsed = tickerngFinancialResponse.safeParse(await lookup(company.ticker, providerQuery));
        if (!parsed.success || parsed.data.some((line) => line.symbol !== company.ticker)) {
            return throwAppError('TickerNG returned invalid financial data', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
        }

        const sourceDocuments = await findSourceDocuments(company.ticker, parsed.data, sourceService);
        const drafts = normalizeFinancialLines(company.id, query, parsed.data, sourceDocuments);
        if (!drafts.length) return throwAppError('Financial data was not found', 'FINANCIAL_DATA_NOT_FOUND');
        return saveMetrics(company.id, drafts);
    }

    return { get, refresh };
}

async function requireStoredCompany(ticker: string): Promise<StoredCompany> {
    return await findByTicker(ticker) ?? throwAppError('Company not found', 'NOT_FOUND');
}

// Normalize supported provider lines into the five stored metric concepts.
export function normalizeFinancialLines(
    companyId: string,
    query: FinancialQuery,
    lines: TickerngFinancialLine[],
    sourceDocuments: SourceDocument[]
): FinancialMetricDraft[] {
    const drafts: FinancialMetricDraft[] = [];
    const seen = new Map<string, string>();
    for (const line of lines) {
        const metricCode = metricNames[normalizeLineItem(line.lineItem)];
        if (!metricCode) continue;
        const draft = normalizeLine(companyId, query, line, metricCode, sourceDocuments);
        const identity = JSON.stringify([
            draft.metricCode, 
            draft.periodType, 
            draft.periodLabel, 
            draft.periodStart, 
            draft.periodEnd,
            draft.statementType, 
            draft.statementBasis
        ]);
        const previousValue = seen.get(identity);
        if (previousValue && previousValue !== draft.value) {
            return throwAppError('TickerNG returned conflicting financial lines', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
        }
        if (!previousValue) {
            seen.set(identity, draft.value);
            drafts.push(draft);
        }
    }
    return drafts;
}

// Convert one provider line while keeping its reported value, unit, and provenance.
function normalizeLine(
    companyId: string,
    query: FinancialQuery,
    line: TickerngFinancialLine,
    metricCode: FinancialMetricCode,
    sourceDocuments: SourceDocument[]
): FinancialMetricDraft {
    const { currency, multiplier } = readUnit(line.unit, line.currency);
    const reportedValue = readDecimal(line.value);
    const value = reportedValue.mul(multiplier);
    if (line.naira !== null && line.naira !== undefined) {
        if (currency !== 'NGN' || !value.eq(readDecimal(line.naira))) {
            return throwAppError('TickerNG normalized value does not match its reported unit', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
        }
    }

    const periodLabel = line.period ?? query.period ?? (query.year === undefined ? null : String(query.year));
    if (!periodLabel) return throwAppError('TickerNG financial data has no reporting period', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    const statementType = statementFor(metricCode);
    if (line.statement && statementType !== statementTypeFor(line.statement)) {
        return throwAppError('TickerNG financial line has the wrong statement type', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    if (query.statement !== 'all' && statementType !== statementTypeFor(query.statement)) {
        return throwAppError('TickerNG financial line does not match the requested statement', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    if (line.scope && line.scope !== query.scope) {
        return throwAppError('TickerNG financial line does not match the requested statement basis', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    if (line.fiscalYear !== null && line.fiscalYear !== undefined &&
        query.year !== undefined && line.fiscalYear !== query.year) {
        return throwAppError('TickerNG financial line does not match the requested year', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    const statementBasis = line.scope === 'company' || (line.scope === undefined && query.scope === 'company')
        ? 'STANDALONE' : 'CONSOLIDATED';
    const periodType = line.periodType ?? inferPeriodType(periodLabel);
    const providerCheckStatus = readProviderCheck(line.checks);
    const providerSourceUrl = line.source?.url ?? line.source?.href ?? line.source?.sourceUrl ?? line.sourceUrl ?? null;
    const sourceDocument = providerSourceUrl
        ? sourceDocuments.filter((document) => document.sourceUrl === providerSourceUrl)
        : [];
    const sourceDocumentId = sourceDocument.length === 1 ? sourceDocument[0].id : null;
    const periodBasis = line.cumulative === true ? 'YEAR_TO_DATE' : line.cumulative === false ? 'STANDALONE' : 'UNKNOWN';
    const consistencyStatus = providerCheckStatus === 'FAIL'
        ? 'DISCREPANCY' : providerCheckStatus === 'OK' ? 'PASSED' : 'NOT_CHECKED';
    const draft: FinancialMetricDraft = {
        metricCode,
        value: value.toFixed(),
        reportedValue: reportedValue.toFixed(),
        currency,
        reportedUnit: line.unit,
        fiscalYear: line.fiscalYear ?? query.year ?? readFiscalYear(periodLabel),
        periodType,
        periodLabel,
        periodStart: line.periodStart ?? null,
        periodEnd: line.periodEnd ?? null,
        statementType,
        statementBasis,
        periodBasis,
        flowType: flowFor(metricCode),
        cumulative: line.cumulative ?? null,
        verificationStatus: 'UNVERIFIED',
        extractionOrigin: 'PROVIDER_SUPPLIED',
        providerCheckStatus,
        consistencyStatus,
        consistencyNote: providerCheckStatus === 'FAIL' ? 'TickerNG arithmetic check failed' : null,
        sourcePageNumber: line.source?.page ?? null,
        sourceRow: line.source?.row ?? line.source?.rowText ?? null,
        providerSourceUrl,
        sourceDocumentId,
        reportedAt: line.reportedAt ?? null,
        ingestionKey: makeIngestionKey(companyId, {
            metricCode, value: value.toFixed(), reportedValue: reportedValue.toFixed(), currency,
            reportedUnit: line.unit, fiscalYear: line.fiscalYear ?? query.year ?? readFiscalYear(periodLabel),
            periodType, periodLabel, periodStart: line.periodStart ?? null, periodEnd: line.periodEnd ?? null,
            statementType, statementBasis, periodBasis, cumulative: line.cumulative ?? null,
            providerSourceUrl, sourcePageNumber: line.source?.page ?? null, sourceRow: line.source?.row ?? null,
            providerCheckStatus
        })
    };
    return draft;
}

// Find exact provider URLs in Source & Evidence without manufacturing a document.
async function findSourceDocuments(ticker: string, lines: TickerngFinancialLine[], sourceService: SourceService) {
    const hasSourceUrl = lines.some((line) => line.source?.url || line.source?.href ||
        line.source?.sourceUrl || line.sourceUrl);
    if (!hasSourceUrl) return [];
    try {
        return (await sourceService.list(ticker, { limit: 50, offset: 0 })).documents;
    } catch (error) {
        if (isAppError(error) && error.errorCode.startsWith('SOURCE_PROVIDER_')) return [];
        throw error;
    }
}

// Convert the public query into a cursor-bound identity.
function makeQueryKey(query: FinancialQuery) {
    return createHash('sha256').update(JSON.stringify([
        query.year, query.period, query.statement, query.scope
    ])).digest('hex');
}

// Decode only cursors produced for the same filter set.
function readCursor(cursor: string | undefined, queryKey: string) {
    if (!cursor) return 0;
    try {
        const bytes = Buffer.from(cursor, 'base64url');
        if (bytes.toString('base64url') !== cursor) return throwAppError('Invalid financial cursor', 'VALIDATION_ERROR');
        const decoded = bytes.toString('utf8');
        const parsed = cursorPosition.safeParse(JSON.parse(decoded));
        if (parsed.success && parsed.data.queryKey === queryKey) return parsed.data.offset;
    } catch {
        // The caller receives the same validation error for malformed and mismatched cursors.
    }
    return throwAppError('Invalid financial cursor', 'VALIDATION_ERROR');
}

// Serialize Decimal values without exposing Prisma or provider objects through the API.
function formatPage(rows: FinancialMetricRow[], hasMore: boolean, queryKey: string, offset: number, limit: number) {
    return {
        metrics: rows.map((row) => ({
            id: row.id,
            metricCode: row.metricCode,
            value: row.value.toFixed(),
            reportedValue: row.reportedValue.toFixed(),
            currency: row.currency,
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
            ? encodeCursor({ queryKey, offset: offset + limit }) : null
    };
}

// Encode a bounded offset as an opaque cursor tied to the original filters.
function encodeCursor(position: z.infer<typeof cursorPosition>) {
    return Buffer.from(JSON.stringify(position)).toString('base64url');
}

// Normalize provider labels only at the external boundary.
function normalizeLineItem(lineItem: string) {
    return lineItem.trim().toLowerCase().replace(/[\u2019']/g, '')
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

// Map the five supported metrics to their accounting statement and flow type.
function statementFor(metricCode: FinancialMetricCode): FinancialStatementType {
    switch (metricCode) {
        case 'REVENUE':
        case 'NET_INCOME':
            return 'INCOME';
        case 'TOTAL_ASSETS':
        case 'TOTAL_LIABILITIES':
            return 'BALANCE';
        case 'OPERATING_CASH_FLOW':
            return 'CASHFLOW';
    }
}

// Keep stock metrics separate from period flows.
function flowFor(metricCode: FinancialMetricCode): FinancialFlowType {
    return metricCode === 'TOTAL_ASSETS' || metricCode === 'TOTAL_LIABILITIES' ? 'STOCK' : 'FLOW';
}

// Convert provider statement names to the stored statement enum.
function statementTypeFor(statement: 'income' | 'balance' | 'cashflow') {
    return statement === 'income' ? 'INCOME' : statement === 'balance' ? 'BALANCE' : 'CASHFLOW';
}

// Preserve the provider's check separately from Stock Buddy verification.
function readProviderCheck(checks: 'ok' | 'fail' | 'unverified' | 'unchecked' | null | undefined): ProviderCheckStatus {
    return checks === 'ok' ? 'OK' : checks === 'fail' ? 'FAIL' : 'UNVERIFIED';
}

// Keep an unrecognized period explicit instead of assuming a calendar year.
function inferPeriodType(period: string): FinancialPeriodType {
    const normalized = period.trim().toUpperCase().replace(/[\s_-]+/g, '');
    if (/^\d{4}$/.test(normalized) || normalized.startsWith('FY')) return 'FY';
    if (normalized.includes('H1') || normalized.includes('HALFYEAR')) return 'H1';
    if (normalized.includes('Q1')) return 'Q1';
    if (normalized.includes('Q2')) return 'Q2';
    if (normalized.includes('Q3')) return 'Q3';
    if (normalized.includes('Q4')) return 'Q4';
    return 'UNKNOWN';
}

// Read a fiscal year only when the provider made it explicit in the period label.
function readFiscalYear(period: string) {
    const match = /(?:^|[^\d])(\d{4})(?:$|[^\d])/.exec(period);
    return match ? Number(match[1]) : null;
}

// Parse and scale a provider amount with Decimal arithmetic only.
function readDecimal(value: string) {
    try {
        const decimal = new Prisma.Decimal(value);
        if (!decimal.isFinite()) throw new Error('non-finite decimal');
        return decimal;
    } catch {
        return throwAppError('TickerNG returned an invalid financial value', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
}

// Convert supported reported units without applying exchange-rate assumptions.
function readUnit(reportedUnit: string, explicitCurrency: string | null | undefined) {
    const normalized = reportedUnit.trim().toUpperCase().replace(/\u2019/g, "'").replace(/\s+/g, '');
    const compact = normalized.replace(/[',]/g, '');
    const currency = explicitCurrency ?? inferCurrency(normalized);
    if (!currency) return throwAppError('TickerNG financial data has no currency', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    const multiplier = normalized.includes('TRILLION') || compact.includes('000000000000')
        ? '1000000000000'
        : normalized.includes('BILLION') || compact.includes('000000000')
            ? '1000000000'
            : normalized.includes('MILLION') || /^(?:N|NGN)M$/.test(compact) || compact.includes('000000')
                ? '1000000'
                : normalized.includes('THOUSAND') || /^(?:N|NGN)K$/.test(compact) || /^(?:N|NGN)0{3}$/.test(compact)
                    ? '1000' : '1';
    if (!explicitCurrency && multiplier === '1' && !['N', '\u20A6', 'NGN', 'NAIRA'].includes(normalized)) {
        return throwAppError('TickerNG returned an unsupported financial unit', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    return { currency, multiplier: new Prisma.Decimal(multiplier) };
}

// Infer only the documented naira notation; every other currency must be explicit.
function inferCurrency(unit: string) {
    return unit.startsWith('N') || unit.startsWith('\u20A6') || unit.startsWith('NAIRA') ? 'NGN' : null;
}

// Hash the complete normalized identity so retries are idempotent without overwriting corrections.
function makeIngestionKey(companyId: string, identity: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify([companyId, identity])).digest('hex');
}
