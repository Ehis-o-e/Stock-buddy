import type { FinancialMetricCode, Prisma } from '@prisma/client';
import { repositoryClient, runRepositoryTransaction } from '@app-core/repository';
import type { FinancialMetricDraft, FinancialQuery, HistoryOptions, HistoryRead } from './financial.schema';
import { observationKey } from './financial-normalization';
import { financialDate, initialFiscalYearCount, isFullFiscalYear, type FiscalYearWindow } from './financial-period';

const publicFields = {
    id: true,
    companyId: true,
    sourceDocumentId: true,
    metricCode: true,
    value: true,
    reportedValue: true,
    currency: true,
    unitKind: true,
    reportedUnit: true,
    fiscalYear: true,
    periodType: true,
    periodLabel: true,
    periodStart: true,
    periodEnd: true,
    statementType: true,
    statementBasis: true,
    periodBasis: true,
    flowType: true,
    cumulative: true,
    verificationStatus: true,
    extractionOrigin: true,
    providerCheckStatus: true,
    consistencyStatus: true,
    consistencyNote: true,
    sourcePageNumber: true,
    sourceRow: true,
    providerSourceUrl: true,
    reportedAt: true,
    ingestionKey: true,
    restatesId: true,
    createdAt: true,
    updatedAt: true,
    sourceDocument: {
        select: {
            id: true,
            provider: true,
            title: true,
            sourceUrl: true,
            reportingPeriod: true,
            publishedAt: true
        }
    }
} satisfies Prisma.FinancialMetricSelect;

export type FinancialMetricRow = Prisma.FinancialMetricGetPayload<{ select: typeof publicFields }>;

const historyFields = {
    ...publicFields,
    reportedLabel: true,
    sourceDocument: { select: {
        ...publicFields.sourceDocument.select, companyId: true, checksum: true, revision: true
    } }
} satisfies Prisma.FinancialMetricSelect;

export type AnnualCandidate = Prisma.FinancialMetricGetPayload<{ select: typeof historyFields }>;
const historyRowLimit = 1_000;

/** Find the stored consolidated provider figures an operator can corroborate against an audited statement. */
export function listProviderNetIncomeForReview(companyId: string, years: number[]) {
    return repositoryClient.financialMetric.findMany({
        where: { companyId, fiscalYear: { in: years }, metricCode: 'NET_INCOME', currency: 'NGN',
            statementType: 'INCOME', statementBasis: 'CONSOLIDATED', flowType: 'FLOW',
            extractionOrigin: 'PROVIDER_SUPPLIED', providerCheckStatus: { not: 'FAIL' }, consistencyStatus: { not: 'DISCREPANCY' } },
        select: { fiscalYear: true, periodLabel: true, periodType: true, periodStart: true, periodEnd: true,
            value: true, reportedValue: true, reportedUnit: true, currency: true }
    });
}

type FinancialMetricFilters = Pick<FinancialQuery, 'year' | 'period' | 'statement' | 'scope'> & {
    limit: number;
    offset: number;
    window?: FiscalYearWindow;
};

const statementTypes = {
    income: 'INCOME',
    balance: 'BALANCE',
    cashflow: 'CASHFLOW'
} as const;

type FinancialScope = Pick<FinancialQuery, 'statement' | 'scope'>;

/** Read a bounded inventory of recent fiscal years and statement types without loading individual metric rows. */
export function listFiscalYearCoverage(companyId: string, scope: FinancialScope) {
    // Seven period types and three statement types can contribute at most 21 rows per fiscal year.
    return repositoryClient.financialMetric.groupBy({
        by: ['fiscalYear', 'statementType', 'periodType'],
        where: { ...financialScope(companyId, scope), fiscalYear: { not: null } },
        orderBy: [{ fiscalYear: 'desc' }, { statementType: 'asc' }, { periodType: 'asc' }],
        take: initialFiscalYearCount * 21
    });
}

export type FiscalYearCoverage = Awaited<ReturnType<typeof listFiscalYearCoverage>>;

/** Apply the same issuer, statement and reporting scope to coverage and metric reads. */
function financialScope(companyId: string, { statement, scope }: FinancialScope): Prisma.FinancialMetricWhereInput {
    return {
        companyId, statementBasis: scope === 'group' ? 'CONSOLIDATED' : 'STANDALONE',
        ...(statement !== 'all' && { statementType: statementTypes[statement] })
    };
}

// Read only the requested company, period, and statement basis.
export async function listMetrics(companyId: string, filters: FinancialMetricFilters) {
    const periodOrder: Prisma.FinancialMetricOrderByWithRelationInput[] = filters.window
        ? [{ fiscalYear: 'desc' }, { periodEnd: { sort: 'desc', nulls: 'last' } }]
        : [{ periodEnd: 'desc' }, { fiscalYear: 'desc' }];
    const rows = await repositoryClient.financialMetric.findMany({
        where: {
            ...financialScope(companyId, filters),
            ...(filters.window && { fiscalYear: { gte: filters.window.firstYear, lte: filters.window.lastYear } }),
            ...(filters.year !== undefined && { fiscalYear: filters.year }),
            ...(filters.period && { periodLabel: filters.period })
        },
        orderBy: [
            ...periodOrder,
            { metricCode: 'asc' },
            { createdAt: 'desc' },
            { id: 'asc' }
        ],
        skip: filters.offset,
        take: filters.limit + 1,
        select: publicFields
    });

    return { rows: rows.slice(0, filters.limit), hasMore: rows.length > filters.limit };
}

/** Read annual facts for the analysis vocabulary, including the preceding comparison year. */
export function readAnnualCandidates(companyId: string, { basis, years }: HistoryOptions, codes: FinancialMetricCode[]) {
    return repositoryClient.$transaction(async (client) => {
        const annual = {
            companyId, statementBasis: basis, periodType: 'FY', fiscalYear: { gte: 1, lte: 9999 },
            metricCode: { in: codes }
        } satisfies Prisma.FinancialMetricWhereInput;
        const newestFirst = [{ fiscalYear: 'desc' }, { id: 'asc' }] satisfies Prisma.FinancialMetricOrderByWithRelationInput[];
        const dated = await client.financialMetric.findMany({
            where: { ...annual, flowType: 'FLOW', periodStart: { not: null }, periodEnd: { not: null },
                providerCheckStatus: { not: 'FAIL' }, consistencyStatus: { not: 'DISCREPANCY' } },
            orderBy: newestFirst, take: historyRowLimit + 1,
            select: { fiscalYear: true, periodStart: true, periodEnd: true }
        });
        const confirmed = dated.slice(0, historyRowLimit).find(({ periodStart, periodEnd }) =>
            isFullFiscalYear(financialDate(periodStart), financialDate(periodEnd)));
        const labeled = confirmed ? null : await client.financialMetric.findFirst({
            where: annual, orderBy: newestFirst, select: { fiscalYear: true }
        });
        const anchorYear = confirmed?.fiscalYear ?? labeled?.fiscalYear ?? null;
        const anchorStatus: HistoryRead['anchorStatus'] = confirmed ? 'CONFIRMED'
            : anchorYear !== null ? 'LABEL_ONLY' : 'NONE';
        if (anchorYear === null) return { anchorYear, anchorStatus, rows: [], truncated: false };

        const rows = await client.financialMetric.findMany({
            where: { ...annual,
                fiscalYear: { gte: Math.max(1, anchorYear - years), lte: anchorYear } },
            orderBy: newestFirst,
            select: historyFields,
            take: historyRowLimit + 1
        });
        const truncated = rows.length > historyRowLimit || (!confirmed && dated.length > historyRowLimit);
        return { anchorYear, anchorStatus, rows: rows.slice(0, historyRowLimit), truncated };
    }, { isolationLevel: 'RepeatableRead' });
}

const writeBatchSize = 500;
const observationFields = {
    id: true, value: true, metricCode: true, statementType: true, statementBasis: true, periodType: true,
    periodBasis: true, periodLabel: true, periodStart: true, periodEnd: true, fiscalYear: true, currency: true
} satisfies Prisma.FinancialMetricSelect;

/** Merge one issuer's batch. Concurrent retries converge on unique ingestion keys and source links fill only once. */
export function saveMetrics(companyId: string, drafts: FinancialMetricDraft[]) {
    return runRepositoryTransaction(async (client) => {
        const creates: Prisma.FinancialMetricCreateManyInput[] = [];
        const links = new Map<string, string[]>();
        const batches = Array.from({ length: Math.ceil(drafts.length / writeBatchSize) }, (_, index) =>
            drafts.slice(index * writeBatchSize, (index + 1) * writeBatchSize));

        // Read prior observations before inserting this batch so two new conflicting rows have no inferred ordering.
        for (const batch of batches) {
            const existing = await client.financialMetric.findMany({
                where: { companyId, ingestionKey: { in: [...new Set(batch.flatMap(
                    ({ ingestionKey, legacyIngestionKey }) => legacyIngestionKey ? [ingestionKey, legacyIngestionKey] : [ingestionKey]
                ))] } },
                select: { ingestionKey: true, sourceRow: true }
            });
            const existingByKey = new Map(existing.map((row) => [row.ingestionKey, row]));
            const unmatched = batch.filter((draft) => !existingByKey.has(draft.ingestionKey) &&
                (!draft.legacyIngestionKey || !existingByKey.has(draft.legacyIngestionKey) ||
                    existingByKey.get(draft.legacyIngestionKey)?.sourceRow !== draft.sourceRow));
            const dates = [...new Map(unmatched.flatMap(({ periodEnd }) =>
                periodEnd ? [[periodEnd.toISOString(), periodEnd] as const] : [])).values()];
            const priorRows = unmatched.length ? await client.financialMetric.findMany({
                where: { companyId, OR: [
                    { periodLabel: { in: [...new Set(unmatched.map(({ periodLabel }) => periodLabel))] } },
                    ...(dates.length ? [{ periodEnd: { in: dates } }] : [])
                ] },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                select: observationFields
            }) : [];
            const priorByObservation = new Map(priorRows.reverse().map((row) => [observationKey(row), row]));

            for (const { legacyIngestionKey, ...draft } of batch) {
                const legacy = legacyIngestionKey ? existingByKey.get(legacyIngestionKey) : undefined;
                const stored = existingByKey.get(draft.ingestionKey) ?? (legacy?.sourceRow === draft.sourceRow ? legacy : undefined);
                if (!stored) {
                    const prior = priorByObservation.get(observationKey(draft));
                    creates.push({ ...draft, companyId,
                        restatesId: prior && !prior.value.eq(draft.value) ? prior.id : null });
                }
                if (draft.sourceDocumentId) {
                    const keys = links.get(draft.sourceDocumentId) ?? [];
                    keys.push(stored?.ingestionKey ?? draft.ingestionKey);
                    links.set(draft.sourceDocumentId, keys);
                }
            }
        }

        for (let offset = 0; offset < creates.length; offset += writeBatchSize) {
            await client.financialMetric.createMany({ data: creates.slice(offset, offset + writeBatchSize), skipDuplicates: true });
        }
        for (const [sourceDocumentId, keys] of links) {
            for (let offset = 0; offset < keys.length; offset += writeBatchSize) {
                await client.financialMetric.updateMany({
                    where: { companyId, ingestionKey: { in: keys.slice(offset, offset + writeBatchSize) }, sourceDocumentId: null },
                    data: { sourceDocumentId }
                });
            }
        }
    });
}
