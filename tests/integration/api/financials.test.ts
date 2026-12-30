import { randomUUID } from 'node:crypto';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { tickerngFinancialResponse } from '../../../src/integrations/tickerng/tickerng-financials.schema';
import { normalizeFinancialBatch } from '../../../src/modules/financial-normalization/normalize-financial-batch';
import { financialQuery } from '../../../src/modules/financials/financial.schema';
import { createFinancialService } from '../../../src/modules/financials/financial.service';
import { registerDocument } from '../../../src/modules/sources/source.service';
import { createSourceService } from '../../../src/modules/sources/source.service';

const label = randomUUID().slice(0, 8).toUpperCase();
const ticker = 'FXFIN' + label;
const sourceUrl = 'https://doclib.ngxgroup.com/fixture-financials.pdf';
const revisedSourceUrl = 'https://doclib.ngxgroup.com/fixture-financials-restated.pdf';
const companyProvider = vi.fn(async () => []);

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('Financials API', () => {
    let sectorId: string;
    let sourceDocumentId: string;
    const report = [
        { symbol: ticker, lineItem: 'revenue', value: '3500', unit: 'NGN million', naira: '3500000000',
            checks: 'ok', statement: 'income', scope: 'group', period: 'FY2025', periodType: 'FY', fiscalYear: 2025,
            periodEnd: '2025-12-31', source: { url: sourceUrl, page: 2, row: 'Revenue' } },
        { symbol: ticker, lineItem: 'profit_after_tax', value: '-125', unit: 'NGN million', naira: '-125000000',
            checks: 'ok', statement: 'income', scope: 'group', period: 'FY2025', periodType: 'FY', fiscalYear: 2025,
            periodEnd: '2025-12-31', source: { url: sourceUrl, page: 2, row: 'Profit after tax' } },
        { symbol: ticker, lineItem: 'total_assets', value: '10000', unit: 'NGN million', naira: '10000000000',
            checks: 'ok', statement: 'balance', scope: 'group', period: 'FY2025', periodType: 'FY', fiscalYear: 2025,
            periodEnd: '2025-12-31', source: { url: sourceUrl, page: 3, row: 'Total assets' } },
        { symbol: ticker, lineItem: 'total_liabilities', value: '7000', unit: 'NGN million', naira: '7000000000',
            checks: 'ok', statement: 'balance', scope: 'group', period: 'FY2025', periodType: 'FY', fiscalYear: 2025,
            periodEnd: '2025-12-31', source: { url: sourceUrl, page: 3, row: 'Total liabilities' } },
        { symbol: ticker, lineItem: 'net_cash_from_operating_activities', value: '900', unit: 'NGN million', naira: '900000000',
            checks: 'ok', statement: 'cashflow', scope: 'group', period: 'FY2025', periodType: 'FY', fiscalYear: 2025,
            periodEnd: '2025-12-31', source: { url: sourceUrl, page: 4, row: 'Net cash from operating activities' } }
    ];
    const financialsLookup = vi.fn(async () => report);

    beforeAll(async () => {
        const sector = await prisma.sector.create({ data: { name: label, normalizedName: label.toLowerCase() } });
        sectorId = sector.id;
        await prisma.company.create({
            data: { name: 'Fictional Financial Fixture', normalizedName: 'fictional financial fixture',
                ticker, exchange: 'NGX', sectorId, lastSyncedAt: new Date() }
        });
        sourceDocumentId = (await registerDocument(ticker, {
            title: 'Synthetic financial fixture report', publisher: 'Stock Buddy test', documentType: 'annual',
            sourceUrl, reportingPeriod: '2025'
        }, true)).id;
    });

    afterAll(async () => {
        if (!sectorId) return;
        const companies = await prisma.company.findMany({ where: { sectorId }, select: { id: true } });
        const companyIds = companies.map(({ id }) => id);
        await prisma.financialMetric.deleteMany({ where: { companyId: { in: companyIds } } });
        await prisma.sourcePassage.deleteMany({ where: { sourceDocument: { companyId: { in: companyIds } } } });
        await prisma.sourceDocument.deleteMany({ where: { companyId: { in: companyIds } } });
        await prisma.company.deleteMany({ where: { sectorId } });
        await prisma.sector.delete({ where: { id: sectorId } });
        await prisma.$disconnect();
    });

    it('normalizes and stores sourced metrics, then serves them locally', async () => {
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup }));
        const path = '/api/v1/stocks/' + ticker + '/financials';
        const first = await api.get(path).query({ year: 2025, limit: 50 }).expect(200);

        expect(first.body.data.metrics).toHaveLength(5);
        expect(first.body.data.metrics.find((metric: { metricCode: string }) => metric.metricCode === 'REVENUE'))
            .toMatchObject({ value: '3500000000', currency: 'NGN', verificationStatus: 'UNVERIFIED',
                providerCheckStatus: 'OK', sourceDocument: { id: sourceDocumentId, pageNumber: 2 } });
        expect(companyProvider).not.toHaveBeenCalled();
        expect(financialsLookup).toHaveBeenCalledTimes(1);

        const second = await api.get(path).query({ year: 2025, limit: 50 }).expect(200);
        expect(second.body.data.metrics).toHaveLength(5);
        expect(financialsLookup).toHaveBeenCalledTimes(1);
        expect(await prisma.financialMetric.count({ where: { company: { ticker } } })).toBe(5);

        const page = await api.get(path).query({ year: 2025, limit: 2 }).expect(200);
        expect(page.body.data.metrics).toHaveLength(2);
        expect(page.body.data.nextCursor).toEqual(expect.any(String));
        const nextPage = await api.get(path).query({ year: 2025, limit: 2, cursor: page.body.data.nextCursor }).expect(200);
        expect(nextPage.body.data.metrics).toHaveLength(2);
        expect(financialsLookup).toHaveBeenCalledTimes(1);

        await registerDocument(ticker, {
            title: 'Synthetic financial fixture restatement', publisher: 'Stock Buddy test', documentType: 'annual',
            sourceUrl: revisedSourceUrl, reportingPeriod: '2025', revision: 'restated'
        }, true);
        const revisedReport = report.map((line) => ({
            ...line,
            value: line.lineItem === 'revenue' ? '3600' : line.value,
            naira: line.lineItem === 'revenue' ? '3600000000' : line.naira,
            source: { ...line.source, url: revisedSourceUrl }
        }));
        financialsLookup.mockResolvedValueOnce(revisedReport);
        const financialService = createFinancialService({
            sourceService: createSourceService(async () => ({ symbol: ticker, count: 0, filings: [] })),
            lookup: financialsLookup
        });
        await financialService.refresh(ticker, financialQuery.parse({ year: '2025', limit: '50' }));
        const revenueRows = await prisma.financialMetric.findMany({
            where: { company: { ticker }, metricCode: 'REVENUE' }, orderBy: { createdAt: 'asc' }
        });
        expect(revenueRows).toHaveLength(2);
        expect(revenueRows[1].value.toString()).toBe('3600000000');
        expect(revenueRows[1].restatesId).toBe(revenueRows[0].id);
        expect(await prisma.financialMetric.count({ where: { company: { ticker } } })).toBe(10);
    }, 60_000);

    it('returns a partial import and preserves both sourced values across an explicit retry', async () => {
        const original = { lineItem: 'revenue', value: '100', unit: 'NGN', statement: 'income', period: 'FY2024',
            periodStart: '2024-01-01', periodEnd: '2024-12-31', checks: 'ok', source: { url: sourceUrl, page: 2 } };
        const batch = { symbol: ticker, scope: 'group', items: [
            original, original, { ...original, value: '120', checks: 'restated', source: { url: revisedSourceUrl, page: 3 } },
            { ...original, lineItem: 'net_income', value: '25', unit: 'NGN bags' }
        ] };
        const lookup = vi.fn(async () => batch);
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup: lookup }));
        const path = '/api/v1/stocks/' + ticker + '/financials';
        const response = await api.get(path).query({ year: 2024, statement: 'income' }).expect(200);
        expect(response.body.data.import).toMatchObject({ status: 'PARTIAL', acceptedRows: 2, withheldRows: 1,
            duplicateRows: 1, issues: [{ code: 'CONFLICTING_VALUES', count: 1 }, { code: 'UNSUPPORTED_UNIT', count: 1 }] });
        expect(response.body.data.metrics).toEqual(expect.arrayContaining([
            expect.objectContaining({ value: '100', sourceDocument: expect.objectContaining({ id: sourceDocumentId }) }),
            expect.objectContaining({ value: '120', providerRestated: true, providerCheckStatus: 'UNVERIFIED' })
        ]));

        const cached = await api.get(path).query({ year: 2024, statement: 'income' }).expect(200);
        expect(cached.body.data.metrics).toEqual(response.body.data.metrics);
        expect(lookup).toHaveBeenCalledTimes(1);
        const service = createFinancialService({ sourceService: createSourceService(async () => []), lookup });
        const retry = await service.refresh(ticker, financialQuery.parse({ year: '2024', statement: 'income' }));
        expect(retry.metrics.map(({ id }) => id)).toEqual(response.body.data.metrics.map(({ id }: { id: string }) => id));
        expect(await prisma.financialMetric.count({ where: { company: { ticker }, fiscalYear: 2024 } })).toBe(2);
    });

    it('distinguishes an unusable batch from a provider response containing no matching data', async () => {
        const row = { lineItem: 'revenue', value: '100', unit: 'NGN bags', period: '2023' };
        const lookup = vi.fn(async () => ({ symbol: ticker, scope: 'group', items: [row] }));
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup: lookup }));
        const path = '/api/v1/stocks/' + ticker + '/financials?year=2023';
        const invalid = await api.get(path).expect(502);
        expect(invalid.body.error).toMatchObject({ code: 'FINANCIAL_PROVIDER_INVALID_RESPONSE',
            details: { acceptedRows: 0, withheldRows: 1, issues: [{ code: 'UNSUPPORTED_UNIT', count: 1 }] } });
        lookup.mockResolvedValueOnce({ symbol: ticker, scope: 'group', items: [] });
        const empty = await api.get(path).expect(404);
        expect(empty.body.error.code).toBe('FINANCIAL_DATA_NOT_FOUND');
    });

    it('preserves standalone accounting labels and normalizes exact monetary, per-share, and ratio units', async () => {
        const annual = { statement: 'income', period: 'FY2025', periodStart: '2025-01-01', periodEnd: '2025-12-31', checks: 'ok' };
        const lookup = vi.fn(async () => ({ symbol: ticker, scope: 'company', items: [
            { ...annual, lineItem: '  Turnover  ', unit: 'NGN million', value: '1,000' },
            { ...annual, lineItem: 'Gross profit', unit: 'NGN million', value: '400' },
            { ...annual, lineItem: 'Basic EPS', unit: 'kobo per share', value: '250' },
            { ...annual, lineItem: 'Net income', unit: 'NGN million', value: '80' },
            { ...annual, lineItem: 'Capital adequacy ratio', statement: 'balance', unit: '%', value: '16' }
        ] }));
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup: lookup }));
        const base = '/api/v1/stocks/' + ticker;
        const imported = await api.get(base + '/financials?year=2025&scope=company').expect(200);
        expect(imported.body.data.metrics).toEqual(expect.arrayContaining([
            expect.objectContaining({ metricCode: 'REVENUE', value: '1000000000', unitKind: 'CURRENCY' }),
            expect.objectContaining({ metricCode: 'GROSS_PROFIT', value: '400000000' }),
            expect.objectContaining({ metricCode: 'NET_INCOME', value: '80000000' }),
            expect.objectContaining({ metricCode: 'BASIC_EPS', value: '2.5', unitKind: 'CURRENCY_PER_SHARE' }),
            expect.objectContaining({ metricCode: 'REGULATORY_CAPITAL_RATIO', value: '0.16', unitKind: 'RATIO', currency: null })
        ]));
        expect(JSON.stringify(imported.body)).not.toContain('  Turnover  ');
        const stored = await prisma.financialMetric.findFirstOrThrow({
            where: { company: { ticker }, metricCode: 'REVENUE', statementBasis: 'STANDALONE' }
        });
        expect(stored).toMatchObject({ reportedLabel: '  Turnover  ', dictionaryVersion: 2 });

        const netIncome = await prisma.financialMetric.findFirstOrThrow({
            where: { company: { ticker }, metricCode: 'NET_INCOME', statementBasis: 'STANDALONE' }
        });
        expect(netIncome.reportedLabel).toBe('Net income');
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it('reuses older rows whose ingestion keys did not include provider rowText', async () => {
        const company = await prisma.company.findUniqueOrThrow({ where: { exchange_ticker: { exchange: 'NGX', ticker } } });
        const batch = { symbol: ticker, scope: 'group', items: [{ lineItem: 'revenue', value: '100', unit: 'NGN',
            period: '2022', source: { url: sourceUrl, page: 2, rowText: 'Revenue' } }] };
        const query = financialQuery.parse({ year: '2022' });
        const { drafts: [{ legacyIngestionKey, ...draft }] } = normalizeFinancialBatch(tickerngFinancialResponse.parse(batch),
            { companyId: company.id, selection: query });
        if (!legacyIngestionKey) throw new Error('Expected a legacy rowText ingestion key');
        const stored = await prisma.financialMetric.create({ data: { ...draft, ingestionKey: legacyIngestionKey,
            companyId: company.id } });
        const service = createFinancialService({ sourceService: createSourceService(async () => []), lookup: async () => batch });

        const result = await service.refresh(ticker, query);
        expect(result.metrics).toMatchObject([{ id: stored.id, sourceDocument: { id: sourceDocumentId } }]);
        expect(await prisma.financialMetric.count({ where: { companyId: company.id, fiscalYear: 2022 } })).toBe(1);
    });

    it('does not import an unknown issuer from a financial request', async () => {
        const unknownTicker = 'MISSING' + randomUUID().slice(0, 8).toUpperCase();
        const unknownCompanyProvider = vi.fn(async () => []);
        const unknownFinancialsLookup = vi.fn(async () => report);
        const api = request(createApp({ enableAuth: false,
            companyProvider: unknownCompanyProvider, financialsLookup: unknownFinancialsLookup }));

        const response = await api.get('/api/v1/stocks/' + unknownTicker + '/financials')
            .query({ year: 2025 }).expect(404);

        expect(response.body.error.code).toBe('NOT_FOUND');
        expect(unknownCompanyProvider).not.toHaveBeenCalled();
        expect(unknownFinancialsLookup).not.toHaveBeenCalled();
    });

    it('keeps archived observations in PostgreSQL while importing and returning only current provider facts', async () => {
        const company = await prisma.company.findUniqueOrThrow({ where: { exchange_ticker: { exchange: 'NGX', ticker } } });
        const batch = { symbol: ticker, scope: 'group', items: [{ lineItem: 'Total Assets', value: '200',
            unit: 'NGN', period: 'FY2017', periodEnd: '2017-12-31', statement: 'balance', checks: 'ok' }] };
        const query = financialQuery.parse({ year: '2017', statement: 'balance' });
        const { drafts: [{ legacyIngestionKey: _legacy, periodEvidence: _evidence, ...draft }] } =
            normalizeFinancialBatch(tickerngFinancialResponse.parse(batch), { companyId: company.id, selection: query });
        const archived = await prisma.financialMetric.create({ data: {
            ...draft, companyId: company.id, dataProvider: 'INVESTO', ingestionKey: randomUUID(), value: '100', reportedValue: '100'
        } });
        const lookup = vi.fn(async () => batch);
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup: lookup }));
        const path = '/api/v1/stocks/' + ticker + '/financials?year=2017&statement=balance';

        const { body } = await api.get(path).expect(200);
        expect(body.data.metrics).toEqual([expect.objectContaining({ value: '200', restatesId: null })]);
        expect((await api.get(path).expect(200)).body.data.metrics).toEqual(body.data.metrics);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(await prisma.financialMetric.findUnique({ where: { id: archived.id } })).toEqual(archived);
    });
});
