import { randomUUID } from 'node:crypto';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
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
});
