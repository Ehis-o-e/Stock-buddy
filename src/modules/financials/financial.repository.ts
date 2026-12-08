import type { Prisma } from '@prisma/client';
import { repositoryClient, runRepositoryTransaction } from '@app-core/repository';
import type { FinancialMetricDraft, FinancialQuery } from './financial.schema';

const publicFields = {
    id: true,
    companyId: true,
    sourceDocumentId: true,
    metricCode: true,
    value: true,
    reportedValue: true,
    currency: true,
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

type FinancialMetricFilters = Pick<FinancialQuery, 'year' | 'period' | 'statement' | 'scope'> & {
    limit: number;
    offset: number;
};

const statementTypes = {
    income: 'INCOME',
    balance: 'BALANCE',
    cashflow: 'CASHFLOW'
} as const;

// Read only the requested company, period, and statement basis.
export async function listMetrics(companyId: string, filters: FinancialMetricFilters) {
    const rows = await repositoryClient.financialMetric.findMany({
        where: {
            companyId,
            ...(filters.year !== undefined && { fiscalYear: filters.year }),
            ...(filters.period && { periodLabel: filters.period }),
            ...(filters.statement !== 'all' && { statementType: statementTypes[filters.statement] }),
            statementBasis: filters.scope === 'group' ? 'CONSOLIDATED' : 'STANDALONE'
        },
        orderBy: [
            { periodEnd: 'desc' },
            { fiscalYear: 'desc' },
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

// Preserve an existing row for retries and link changed values to the prior report.
export function saveMetrics(companyId: string, drafts: FinancialMetricDraft[]) {
    return runRepositoryTransaction(async (client) => {
        const ingestionKeys = drafts.map(({ ingestionKey }) => ingestionKey);
        const existing = await client.financialMetric.findMany({
            where: { ingestionKey: { in: ingestionKeys } }, select: publicFields
        });
        const existingByKey = new Map(existing.map((row) => [row.ingestionKey, row]));
        const newDrafts = drafts.filter(({ ingestionKey }) => !existingByKey.has(ingestionKey));
        const priorRows = newDrafts.length ? await client.financialMetric.findMany({
            where: {
                companyId,
                OR: newDrafts.map((draft) => ({
                    metricCode: draft.metricCode,
                    periodType: draft.periodType,
                    periodLabel: draft.periodLabel,
                    periodStart: draft.periodStart,
                    periodEnd: draft.periodEnd,
                    statementType: draft.statementType,
                    statementBasis: draft.statementBasis
                }))
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true, metricCode: true, periodType: true, periodLabel: true,
                periodStart: true, periodEnd: true, statementType: true, statementBasis: true,
                value: true, ingestionKey: true }
        }) : [];
        const priorByIdentity = new Map(priorRows.map((row) => [identityKey(row), row]));
        const creates = newDrafts.map((draft) => {
            const prior = priorByIdentity.get(identityKey(draft));
            return { ...draft, companyId,
                restatesId: prior && prior.value.toString() !== draft.value ? prior.id : null };
        });

        if (creates.length) {
            await client.financialMetric.createMany({ data: creates, skipDuplicates: true });
        }

        const rows = await client.financialMetric.findMany({
            where: { ingestionKey: { in: ingestionKeys } }, select: publicFields
        });
        const rowsByKey = new Map(rows.map((row) => [row.ingestionKey, row]));
        const missingSourceLinks = drafts.filter((draft) => {
            const row = rowsByKey.get(draft.ingestionKey);
            return row && !row.sourceDocumentId && draft.sourceDocumentId;
        });
        for (const draft of missingSourceLinks) {
            await client.financialMetric.updateMany({
                where: { ingestionKey: draft.ingestionKey, sourceDocumentId: null },
                data: { sourceDocumentId: draft.sourceDocumentId }
            });
        }
        const completed = missingSourceLinks.length
            ? await client.financialMetric.findMany({ where: { ingestionKey: { in: ingestionKeys } }, select: publicFields })
            : rows;
        const completedByKey = new Map(completed.map((row) => [row.ingestionKey, row]));
        return drafts.flatMap(({ ingestionKey }) => {
            const row = completedByKey.get(ingestionKey);
            return row ? [row] : [];
        });
    });
}

function identityKey(row: Pick<FinancialMetricDraft, 'metricCode' | 'periodType' | 'periodLabel' |
    'periodStart' | 'periodEnd' | 'statementType' | 'statementBasis'>) {
    return JSON.stringify([row.metricCode, row.periodType, row.periodLabel,
        row.periodStart?.toISOString() ?? null, row.periodEnd?.toISOString() ?? null,
        row.statementType, row.statementBasis]);
}
