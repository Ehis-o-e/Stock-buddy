import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import type { FinancialMetricDraft } from '../../../src/modules/financial-normalization/financial-metric.schema';
import { financialQuery } from '../../../src/modules/financials/financial.schema';
import { createFinancialService } from '../../../src/modules/financials/financial.service';
import { createSourceService } from '../../../src/modules/sources/source.service';

const repository = vi.hoisted(() => ({
    findByTicker: vi.fn(),
    findDocumentsByUrl: vi.fn(),
    listMetrics: vi.fn(),
    saveMetrics: vi.fn()
}));

vi.mock('../../../src/modules/companies/company.repository', async (original) => ({
    ...await original<typeof import('../../../src/modules/companies/company.repository')>(),
    findByTicker: repository.findByTicker
}));
vi.mock('../../../src/modules/financials/financial.repository', async (original) => ({
    ...await original<typeof import('../../../src/modules/financials/financial.repository')>(),
    listMetrics: repository.listMetrics,
    saveMetrics: repository.saveMetrics
}));
vi.mock('../../../src/modules/sources/source.repository', async (original) => ({
    ...await original<typeof import('../../../src/modules/sources/source.repository')>(),
    findDocumentsByUrl: repository.findDocumentsByUrl
}));

afterEach(() => vi.unstubAllEnvs());

it('imports TickerNG statements with evidence and presents stable financial records on repeat reads and imports', async () => {
    vi.stubEnv('FINANCIAL_PERIOD_REVIEW_DIR', '');
    const ticker = 'FXNORMAL';
    const companyId = 'synthetic-company';
    const sourceUrl = 'https://doclib.ngxgroup.com/synthetic-normalization.pdf';
    const document = { id: 'synthetic-document', title: 'Synthetic annual report', sourceUrl, reportingPeriod: '2025' };
    const annual = {
        statement: 'income', period: 'FY2025', periodStart: '2025-01-01', periodEnd: '2025-12-31', checks: 'ok',
        source: { url: sourceUrl, page: 4 }
    };
    const revenue = { ...annual, lineItem: 'Gross earnings', value: '3,500', unit: 'NGN thousand' };
    const lookup = vi.fn(async () => ({
        symbol: ticker, scope: 'group', items: [
            revenue, revenue,
            { ...annual, lineItem: 'Basic EPS', value: '2532', unit: 'kobo per share', periodStart: undefined,
                source: { url: sourceUrl, page: 8 } },
            { ...annual, lineItem: 'Gross profit', value: '100', unit: 'unknown' }
        ]
    }));

    const stored = new Map<string, FinancialMetricDraft>();
    repository.findByTicker.mockResolvedValue({ id: companyId, ticker });
    repository.findDocumentsByUrl.mockResolvedValue([{ id: document.id, sourceUrl }]);
    repository.saveMetrics.mockImplementation(async (_companyId, drafts: FinancialMetricDraft[]) => {
        for (const draft of drafts) stored.set(draft.ingestionKey, draft);
    });
    repository.listMetrics.mockImplementation(async () => ({
        hasMore: false,
        rows: [...stored.values()].map((draft) => ({
            ...draft, id: draft.ingestionKey, value: new Prisma.Decimal(draft.value),
            reportedValue: new Prisma.Decimal(draft.reportedValue),
            sourceDocument: draft.sourceDocumentId === document.id ? document : null
        }))
    }));

    const filingsLookup = vi.fn();
    const api = request(createApp({ enableAuth: false, filingsLookup, financialsLookup: lookup }));
    const path = '/api/v1/stocks/' + ticker;
    const yearPath = path + '/financials?year=2025&scope=group';
    const first = await api.get(yearPath).expect(200);
    expect(first.body.data).toMatchObject({
        import: { status: 'PARTIAL', acceptedRows: 2, duplicateRows: 1, withheldRows: 1 },
        metrics: [
            { metricCode: 'GROSS_EARNINGS', value: '3500000', reportedValue: '3500',
                statementBasis: 'CONSOLIDATED', dataProvider: 'TICKERNG', periodStart: '2025-01-01T00:00:00.000Z',
                sourceDocument: { id: document.id, pageNumber: 4 }, providerSourceUrl: sourceUrl },
            { metricCode: 'BASIC_EPS', value: '25.32', reportedValue: '2532', periodStart: null,
                sourceDocument: { id: document.id, pageNumber: 8 } }
        ]
    });
    expect(first.body.data.import.issues).toEqual(expect.arrayContaining([
        { code: 'PERIOD_DATES_MISSING', count: 1 }, { code: 'UNSUPPORTED_UNIT', count: 1 }
    ]));
    expect((await api.get(yearPath).expect(200)).body.data.metrics).toEqual(first.body.data.metrics);
    expect(lookup).toHaveBeenCalledTimes(1);

    const service = createFinancialService({ sourceService: createSourceService(filingsLookup), lookup });
    const repeated = await service.refresh(ticker, financialQuery.parse({ year: '2025', scope: 'group' }));
    expect(repeated.metrics.map(({ id }) => id)).toEqual(first.body.data.metrics.map(({ id }: { id: string }) => id));
    expect(stored.size).toBe(2);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(filingsLookup).not.toHaveBeenCalled();
    await api.get(path + '/analysis').expect(404);
});
