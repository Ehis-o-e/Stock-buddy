import { Prisma, type FinancialMetricCode } from '@prisma/client';
import { repositoryClient, runRepositoryTransaction } from '@app-core/repository';
import type { FinancialMetricDraft } from '../financial-normalization/financial-metric.schema';
import { observationKey } from '../financial-normalization/normalize-financial-batch';
import type { FinancialQuery } from './financial.schema';
import { initialFiscalYearCount, type FiscalYearWindow } from './financial-period';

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
    periodReviewStatus: true,
    periodEvidence: true,
    statementType: true,
    statementBasis: true,
    periodBasis: true,
    flowType: true,
    cumulative: true,
    verificationStatus: true,
    extractionOrigin: true,
    dataProvider: true,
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

// Earlier TickerNG imports and independently reviewed observations did not record a data provider.
const activeFinancialProviders = {
    OR: [{ dataProvider: null }, { dataProvider: 'TICKERNG' }]
} satisfies Prisma.FinancialMetricWhereInput;

const visiblePeriods = {
    OR: [{ periodReviewStatus: null }, { periodReviewStatus: 'UNCONFIRMED' }]
} satisfies Prisma.FinancialMetricWhereInput;

/** Find the stored consolidated provider figures an operator can corroborate against an audited statement. */
export function listProviderNetIncomeForReview(companyId: string, years: number[]) {
    return repositoryClient.financialMetric.findMany({
        where: { companyId, ...activeFinancialProviders, fiscalYear: { in: years }, metricCode: 'NET_INCOME', currency: 'NGN',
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

// A bank and an operating company may supply different income measures. Keep each measure's own code.
const annualRefreshInputs = {
    INCOME: [['NET_INCOME'], ['BASIC_EPS'], ['DILUTED_EPS'], ['REVENUE', 'NET_INTEREST_INCOME']],
    BALANCE: [['TOTAL_ASSETS'], ['ORDINARY_EQUITY', 'EQUITY_ATTRIBUTABLE_TO_OWNERS', 'TOTAL_EQUITY']],
    CASHFLOW: [['OPERATING_CASH_FLOW']]
} satisfies Record<FinancialMetricRow['statementType'], FinancialMetricCode[][]>;
const annualRefreshCodes = Object.values(annualRefreshInputs).flat(2);

/** Count stored statement coverage and separately identify statements with usable annual dates. */
export async function listFiscalYearCoverage(companyId: string, scope: FinancialScope) {
    const where = financialScope(companyId, scope);
    const [rows, annual] = await Promise.all([repositoryClient.financialMetric.groupBy({
        by: ['fiscalYear', 'statementType', 'periodType', 'periodReviewStatus'],
        where: { ...where, ...visiblePeriods, fiscalYear: { not: null } },
        orderBy: [{ fiscalYear: 'desc' }, { statementType: 'asc' }, { periodType: 'asc' }],
        take: (initialFiscalYearCount + 1) * 42
    }), repositoryClient.financialMetric.groupBy({
        by: ['fiscalYear', 'statementType', 'metricCode'],
        where: { ...where, fiscalYear: { not: null }, periodType: 'FY', periodReviewStatus: null,
            metricCode: { in: annualRefreshCodes },
            providerCheckStatus: { not: 'FAIL' }, consistencyStatus: { not: 'DISCREPANCY' },
            periodEnd: { not: null }, OR: [{ flowType: 'STOCK' }, { periodStart: { not: null } }] },
        orderBy: { fiscalYear: 'desc' }, take: (initialFiscalYearCount + 1) * annualRefreshCodes.length * 3
    })]);
    const dated = new Map<string, Set<FinancialMetricCode>>();
    for (const { fiscalYear, statementType, metricCode } of annual) {
        const key = `${fiscalYear}:${statementType}`;
        const codes = dated.get(key) ?? new Set();
        codes.add(metricCode);
        dated.set(key, codes);
    }
    return rows.map(({ periodReviewStatus, ...row }) => {
        const codes = dated.get(`${row.fiscalYear}:${row.statementType}`);
        return { ...row, periodType: periodReviewStatus ? 'UNKNOWN' as const : row.periodType,
            hasDatedAnnual: !!codes, hasAnnualInputs: annualRefreshInputs[row.statementType]
                .every((alternatives) => alternatives.some((code) => codes?.has(code))) };
    });
}

export type FiscalYearCoverage = Awaited<ReturnType<typeof listFiscalYearCoverage>>;

/** Apply the same issuer, statement and reporting scope to coverage and metric reads. */
function financialScope(companyId: string, { statement, scope }: FinancialScope): Prisma.FinancialMetricWhereInput {
    return {
        companyId, statementBasis: scope === 'group' ? 'CONSOLIDATED' : 'STANDALONE',
        AND: [activeFinancialProviders],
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
            ...visiblePeriods,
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

const writeBatchSize = 500;
const observationFields = {
    id: true, value: true, metricCode: true, statementType: true, statementBasis: true, periodType: true,
    periodBasis: true, periodLabel: true, periodStart: true, periodEnd: true, fiscalYear: true, currency: true
} satisfies Prisma.FinancialMetricSelect;

/** Load the original stored provider rows for a bounded, single-issuer backfill, without importing new data. */
export async function listProviderPeriodRows(companyId: string, year?: number): Promise<FinancialMetricDraft[]> {
    const limit = 20_000;
    const rows = await repositoryClient.financialMetric.findMany({ where: {
        companyId, ...activeFinancialProviders, extractionOrigin: 'PROVIDER_SUPPLIED', periodEvidence: { equals: Prisma.DbNull },
        ...(year !== undefined && { fiscalYear: year })
    }, orderBy: { ingestionKey: 'asc' }, take: limit + 1 });
    if (rows.length > limit) throw new Error('Backfill exceeds 20,000 observations. Select one provider year.');
    return rows.map(({ id: _id, companyId: _company, createdAt: _created, updatedAt: _updated,
        restatesId: _restates, periodEvidence: _evidence, periodReviewStatus, reportedLabel, dictionaryVersion,
        value, reportedValue, ...row }) => ({ ...row, value: value.toFixed(), reportedValue: reportedValue.toFixed(),
        reportedLabel: reportedLabel ?? undefined, dictionaryVersion: dictionaryVersion ?? undefined,
        periodReviewStatus: periodReviewStatus ?? undefined }));
}

/** Merge one issuer's batch. Concurrent retries converge on unique ingestion keys and source links fill only once. */
export function saveMetrics(companyId: string, drafts: FinancialMetricDraft[]) {
    return runRepositoryTransaction(async (client) => {
        const creates: Prisma.FinancialMetricCreateManyInput[] = [];
        const links = new Map<string, string[]>();
        const originalAliases = new Map<string, string>();
        const reviewedOriginals: string[] = [];
        const unconfirmedOriginals: string[] = [];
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
            const unmatched = batch.filter((draft) => !draft.periodEvidence && !existingByKey.has(draft.ingestionKey) &&
                (!draft.legacyIngestionKey || !existingByKey.has(draft.legacyIngestionKey) ||
                    existingByKey.get(draft.legacyIngestionKey)?.sourceRow !== draft.sourceRow));
            const dates = [...new Map(unmatched.flatMap(({ periodEnd }) =>
                periodEnd ? [[periodEnd.toISOString(), periodEnd] as const] : [])).values()];
            const priorRows = unmatched.length ? await client.financialMetric.findMany({
                where: { companyId, AND: [activeFinancialProviders], OR: [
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
                const storedKey = stored?.ingestionKey ?? draft.ingestionKey;
                if (draft.periodReviewStatus) {
                    if (storedKey !== draft.ingestionKey) originalAliases.set(draft.ingestionKey, storedKey);
                    (draft.periodReviewStatus === 'RESOLVED_ORIGINAL' ? reviewedOriginals : unconfirmedOriginals).push(storedKey);
                }
                if (!stored) {
                    const prior = priorByObservation.get(observationKey(draft));
                    creates.push({ ...draft, companyId,
                        restatesId: !draft.periodEvidence && prior && !prior.value.eq(draft.value) ? prior.id : null });
                }
                if (draft.sourceDocumentId) {
                    const keys = links.get(draft.sourceDocumentId) ?? [];
                    keys.push(storedKey);
                    links.set(draft.sourceDocumentId, keys);
                }
            }
        }

        for (const row of creates) {
            const evidence = row.periodEvidence;
            if (evidence && typeof evidence === 'object' && 'originalKey' in evidence && typeof evidence.originalKey === 'string') {
                const alias = originalAliases.get(evidence.originalKey);
                if (alias) row.periodEvidence = { ...evidence, originalKey: alias };
            }
        }
        for (let offset = 0; offset < creates.length; offset += writeBatchSize) {
            await client.financialMetric.createMany({ data: creates.slice(offset, offset + writeBatchSize), skipDuplicates: true });
        }
        for (const [status, keys] of [['UNCONFIRMED', unconfirmedOriginals], ['RESOLVED_ORIGINAL', reviewedOriginals]] as const) {
            for (let offset = 0; offset < keys.length; offset += writeBatchSize) {
                await client.financialMetric.updateMany({ where: { companyId,
                    ingestionKey: { in: keys.slice(offset, offset + writeBatchSize) },
                    ...(status === 'UNCONFIRMED' ? { periodReviewStatus: null } : {
                        OR: [{ periodReviewStatus: null }, { periodReviewStatus: 'UNCONFIRMED' }]
                    }) }, data: { periodReviewStatus: status } });
            }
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
