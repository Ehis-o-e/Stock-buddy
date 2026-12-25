import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { registerReviewedAnnualIncome } from '../../../src/modules/financials/annual-income-review';
import gtcoReview from '../../../src/modules/financials/reviews/gtco-annual-income-2025.json';
import { registerDocument } from '../../../src/modules/sources/source.service';

const suffix = randomUUID().slice(0, 8).toUpperCase();
const manufacturer = `FXMAKER${suffix}`;
const retailer = `FXRETAIL${suffix}`;
const reviewedIssuer = `FXREVIEW${suffix}`;
const documentUrl = 'https://doclib.ngxgroup.com/fictional-analysis-report.pdf';

/** Exercise the analysis route through the same app that mounts the public API. */
function analysisPath(ticker: string) {
    return `/api/v1/stocks/${ticker}/analysis`;
}

describe('analysis request validation', () => {
    it.each(['years=0', 'years=11', 'years=2.5', 'years=2&years=3', 'basis=group', 'year=2025'])(
        'rejects %s before lookup', async (query) => {
            const companyProvider = vi.fn(async () => []);
            const api = request(createApp({ enableAuth: false, companyProvider }));
            const response = await api.get(`${analysisPath(manufacturer)}?${query}`).expect(400);
            expect(response.body.error.code).toBe('VALIDATION_ERROR');
            expect(companyProvider).not.toHaveBeenCalled();
        });
});

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('historical analysis API', () => {
    let sectorId: string;
    let companyIds: string[] = [];
    let manufacturerId: string;
    let reviewedIssuerId: string;
    let documentId: string;
    const companyProvider = vi.fn(async () => []);
    const financialsLookup = vi.fn(async () => []);

    beforeAll(async () => {
        const sector = await prisma.sector.create({ data: { name: suffix, normalizedName: suffix.toLowerCase() } });
        sectorId = sector.id;
        const companies = await prisma.company.createManyAndReturn({ data: [manufacturer, retailer, reviewedIssuer].map((ticker) => ({
            name: `Fictional issuer ${ticker}`, normalizedName: ticker.toLowerCase(), ticker, sectorId,
            lastSyncedAt: new Date(), exchange: 'NGX'
        })) });
        companyIds = companies.map(({ id }) => id);
        manufacturerId = companies.find(({ ticker }) => ticker === manufacturer)!.id;
        reviewedIssuerId = companies.find(({ ticker }) => ticker === reviewedIssuer)!.id;
        const retailerId = companies.find(({ ticker }) => ticker === retailer)!.id;
        const document = await registerDocument(manufacturer, {
            title: 'Fictional historical analysis report', publisher: 'Stock Buddy test', documentType: 'annual',
            sourceUrl: documentUrl, reportingPeriod: '2025'
        }, true);
        documentId = document.id;
        await prisma.financialMetric.createMany({ data: [
            revenue(manufacturerId, 2025, '150', { sourceDocumentId: documentId, providerSourceUrl: documentUrl,
                sourcePageNumber: 42, sourceRow: 'Private synthetic row text' }),
            revenue(manufacturerId, 2024, '100'), revenue(manufacturerId, 2026, '180', { periodStart: null, periodEnd: null }),
            revenue(retailerId, 2025, '210', { statementBasis: 'STANDALONE',
                periodStart: new Date('2024-10-01'), periodEnd: new Date('2025-09-30') }),
            revenue(retailerId, 2024, '200', { statementBasis: 'STANDALONE',
                periodStart: new Date('2023-10-01'), periodEnd: new Date('2024-09-30') }),
            revenue(reviewedIssuerId, 2025, '85', { metricCode: 'NET_INCOME', periodType: 'UNKNOWN',
                periodLabel: 'Dec-2025', periodStart: null, periodEnd: null }),
            revenue(reviewedIssuerId, 2024, '100', { metricCode: 'NET_INCOME', periodType: 'UNKNOWN',
                periodLabel: 'Dec-2024', periodStart: null, periodEnd: null })
        ] });
    });

    afterAll(async () => {
        try {
            const companyId = { in: companyIds };
            await prisma.analysisSnapshot.deleteMany({ where: { companyId } });
            await prisma.financialMetric.deleteMany({ where: { companyId } });
            await prisma.sourceDocument.deleteMany({ where: { companyId } });
            await prisma.company.deleteMany({ where: { id: companyId } });
            if (sectorId) await prisma.sector.delete({ where: { id: sectorId } });
        } finally {
            await prisma.$disconnect();
        }
    });

    it('returns the same snapshot across concurrent requests and keeps the original evidence after an update', async () => {
        const url = analysisPath(manufacturer.toLowerCase());
        const [first, second] = await Promise.all([
            request(createApp({ enableAuth: false, companyProvider, financialsLookup })).get(url).expect(200),
            request(createApp({ enableAuth: false, companyProvider, financialsLookup })).get(url).expect(200)
        ]);
        const data = first.body.data;
        expect(first.body.success).toBe(true);
        expect(data.company.ticker).toBe(manufacturer);
        expect(data.request).toEqual({ years: 5, basis: 'CONSOLIDATED' });
        expect(data.coverage).toMatchObject({ anchorYear: 2025, anchorStatus: 'CONFIRMED' });
        expect(data.results).toEqual(expect.arrayContaining([
            expect.objectContaining({ resultId: '2025:revenue_growth', status: 'CALCULATED', value: '50' }),
            expect.objectContaining({ resultId: '2025:gross_margin', status: 'UNAVAILABLE', value: null })
        ]));
        expect(data.inputReferences).toEqual(expect.arrayContaining([expect.objectContaining({ value: '150000000',
            source: expect.objectContaining({ documentId, originalUrl: documentUrl,
                page: { number: 42, kind: 'PROVIDER_UNSPECIFIED' } }) })]));
        expect(JSON.stringify(data)).not.toContain('Private synthetic row text');
        expect(second.body.data.snapshot).toEqual(data.snapshot);
        expect(await prisma.analysisSnapshot.count({ where: { companyId: manufacturerId } })).toBe(1);

        const checksum = 'a'.repeat(64);
        await prisma.sourceDocument.update({ where: { id: documentId }, data: { checksum } });
        const newer = await request(createApp({ enableAuth: false, companyProvider, financialsLookup })).get(url).expect(200);
        expect(newer.body.data.snapshot.id).not.toBe(data.snapshot.id);
        expect(newer.body.data.inputReferences.some((entry: { source: { checksum: string } }) =>
            entry.source.checksum === checksum)).toBe(true);
        const saved = await prisma.analysisSnapshot.findUniqueOrThrow({ where: { id: data.snapshot.id } });
        expect(JSON.stringify(saved.inputReferences)).not.toContain(checksum);
        expect(await prisma.analysisSnapshot.count({ where: { companyId: manufacturerId } })).toBe(2);
        expect(companyProvider).not.toHaveBeenCalled();
        expect(financialsLookup).not.toHaveBeenCalled();
    });

    it('analyzes another issuer in a different fiscal calendar and returns an explicit gap for an empty basis', async () => {
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup }));
        const url = analysisPath(retailer);
        const response = await api.get(`${url}?years=2&basis=STANDALONE`).expect(200);
        expect(response.body.data.company.ticker).toBe(retailer);
        expect(response.body.data.results).toEqual(expect.arrayContaining([expect.objectContaining({
            resultId: '2025:revenue_growth', value: '5', scope: 'STANDALONE', period: expect.objectContaining({ end: '2025-09-30' })
        })]));
        const empty = await api.get(url).expect(200);
        expect(empty.body.data).toMatchObject({ coverage: { anchorYear: null }, results: [], limitations: ['NO_ANNUAL_HISTORY'] });
        expect(companyProvider).not.toHaveBeenCalled();
        expect(financialsLookup).not.toHaveBeenCalled();
    });

    it('preserves the catalogue error for a confirmed unknown ticker', async () => {
        const api = request(createApp({ enableAuth: false, companyProvider: async () => [], financialsLookup }));
        const response = await api.get(analysisPath(`MISSING${suffix}`)).expect(404);
        expect(response.body.error.code).toBe('NOT_FOUND');
    });

    it('uses filing-reviewed fiscal years for net income growth and preserves the original provider rows', async () => {
        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup }));
        const url = `${analysisPath(reviewedIssuer)}?years=2`;
        const before = await api.get(url).expect(200);
        expect(before.body.data.limitations).toEqual(['NO_ANNUAL_HISTORY']);

        const review = {
            ticker: reviewedIssuer,
            source: { title: 'Fictional reviewed income statement', publisher: 'Stock Buddy test', documentType: 'annual',
                reportingPeriod: '2025', sourceUrl: documentUrl },
            columns: [
                { fiscalYear: 2024, providerPeriodLabel: 'Dec-2024', periodStart: '2024-01-01', periodEnd: '2024-12-31',
                    profitInNairaThousands: '100000', incomeStatementPage: 127, openingBalancePage: 130 },
                { fiscalYear: 2025, providerPeriodLabel: 'Dec-2025', periodStart: '2025-01-01', periodEnd: '2025-12-31',
                    profitInNairaThousands: '85000', incomeStatementPage: 127, openingBalancePage: 129 }
            ]
        };
        await expect(registerReviewedAnnualIncome({ ...review,
            columns: [{ ...review.columns[0], profitInNairaThousands: '99999' }, review.columns[1]] }, true))
            .rejects.toMatchObject({ errorCode: 'CONFLICT' });
        expect(await prisma.sourceDocument.count({ where: { companyId: reviewedIssuerId } })).toBe(0);

        const saved = await registerReviewedAnnualIncome(review, true);
        expect(await registerReviewedAnnualIncome(review, true)).toEqual(saved);
        const after = await api.get(url).expect(200);
        expect(after.body.data.coverage).toMatchObject({ anchorYear: 2025, anchorStatus: 'CONFIRMED', periods: [
            { fiscalYear: 2024, start: '2024-01-01', end: '2024-12-31' },
            { fiscalYear: 2025, start: '2025-01-01', end: '2025-12-31' }
        ] });
        expect(after.body.data.results).toEqual(expect.arrayContaining([
            expect.objectContaining({ resultId: '2025:net_income_growth', status: 'CALCULATED', value: '-15', warnings: [] })
        ]));
        expect(after.body.data.inputReferences).toEqual(expect.arrayContaining([
            expect.objectContaining({ fiscalYear: 2025, value: '85000000', definition: 'TOTAL_NET_INCOME',
                verificationStatus: 'VERIFIED', scopeEvidence: 'SOURCE_CONFIRMED',
                verificationNote: 'Opening date confirmed on PDF page 129.',
                source: expect.objectContaining({ documentId: saved.sourceDocumentId, originalUrl: documentUrl,
                    page: { number: 127, kind: 'PDF_POSITION' } }) })
        ]));
        expect(after.body.data.snapshot.id).not.toBe(before.body.data.snapshot.id);
        expect((await api.get(url).expect(200)).body.data.snapshot.id).toBe(after.body.data.snapshot.id);
        expect(await prisma.financialMetric.count({ where: { companyId: reviewedIssuerId, periodType: 'UNKNOWN' } })).toBe(2);
        expect(await prisma.financialMetric.count({ where: { companyId: reviewedIssuerId, periodType: 'FY' } })).toBe(2);
        expect(financialsLookup).not.toHaveBeenCalled();
    });

    it('applies bundled evidence from the consolidated analysis URL as matching provider figures become available', async () => {
        const company = await prisma.company.create({ data: {
            name: 'GTCO bundled review test', normalizedName: 'gtco bundled review test', ticker: gtcoReview.ticker,
            exchange: 'NGX', sectorId, lastSyncedAt: new Date()
        } });
        companyIds.push(company.id);
        const [prior, current] = gtcoReview.columns;
        const currentRaw = providerIncome(company.id, current);
        const priorRaw = providerIncome(company.id, prior);
        await prisma.financialMetric.create({ data: currentRaw });

        const api = request(createApp({ enableAuth: false, companyProvider, financialsLookup }));
        const path = analysisPath(gtcoReview.ticker);
        const standalone = await api.get(`${path}?basis=STANDALONE`).expect(200);
        expect(standalone.body.data.limitations).toContain('NO_ANNUAL_HISTORY');
        expect(await prisma.financialMetric.count({ where: { companyId: company.id, periodType: 'FY' } })).toBe(0);

        const consolidated = `${path}?years=2&basis=CONSOLIDATED`;
        const partial = await api.get(consolidated).expect(200);
        expect(partial.body.data.coverage).toMatchObject({ anchorYear: 2025, anchorStatus: 'CONFIRMED' });
        expect(partial.body.data.results).toEqual(expect.arrayContaining([
            expect.objectContaining({ resultId: '2025:net_income_growth', status: 'UNAVAILABLE' })
        ]));

        await prisma.financialMetric.create({ data: priorRaw });
        const [first, second] = await Promise.all([
            api.get(consolidated).expect(200),
            request(createApp({ enableAuth: false, companyProvider, financialsLookup })).get(consolidated).expect(200)
        ]);
        expect(first.body.data.results).toEqual(expect.arrayContaining([
            expect.objectContaining({ resultId: '2025:net_income_growth', status: 'CALCULATED',
                value: '-14.93964790424751503127' })
        ]));
        expect(first.body.data.snapshot.id).toBe(second.body.data.snapshot.id);
        expect(first.body.data.snapshot.id).not.toBe(partial.body.data.snapshot.id);
        expect((await api.get(consolidated).expect(200)).body.data.snapshot.id).toBe(first.body.data.snapshot.id);
        expect(await prisma.financialMetric.count({ where: { companyId: company.id, periodType: 'FY' } })).toBe(2);
        expect(await prisma.financialMetric.count({ where: { companyId: company.id, periodType: 'UNKNOWN' } })).toBe(2);
        expect(financialsLookup).not.toHaveBeenCalled();
    });
});

/** Seed fictional reported millions and exactly corresponding base-currency values. */
function revenue(companyId: string, fiscalYear: number, value: string,
    overrides: Partial<Prisma.FinancialMetricCreateManyInput> = {}): Prisma.FinancialMetricCreateManyInput {
    return {
        companyId, fiscalYear, metricCode: 'REVENUE', value: `${value}000000`, reportedValue: value,
        reportedUnit: 'NGN million', currency: 'NGN', periodType: 'FY', periodLabel: `FY${fiscalYear}`,
        periodStart: new Date(`${fiscalYear}-01-01`), periodEnd: new Date(`${fiscalYear}-12-31`),
        statementType: 'INCOME', statementBasis: 'CONSOLIDATED', periodBasis: 'STANDALONE',
        flowType: 'FLOW', extractionOrigin: 'PROVIDER_SUPPLIED', ingestionKey: randomUUID(), ...overrides
    };
}

/** Seed an undated provider figure that matches a reviewed income column. */
function providerIncome(companyId: string, column: typeof gtcoReview.columns[number]): Prisma.FinancialMetricCreateManyInput {
    return {
        companyId, fiscalYear: column.fiscalYear, metricCode: 'NET_INCOME', value: `${column.profitInNairaThousands}000`,
        reportedValue: column.profitInNairaThousands, currency: 'NGN', reportedUnit: "N'000", periodType: 'UNKNOWN',
        periodLabel: column.providerPeriodLabel, statementType: 'INCOME', statementBasis: 'CONSOLIDATED',
        periodBasis: 'UNKNOWN', flowType: 'FLOW', extractionOrigin: 'PROVIDER_SUPPLIED', ingestionKey: randomUUID()
    };
}
