import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { tickerngFinancialResponse } from '../../../src/integrations/tickerng/tickerng-financials.schema';
import { normalizeFinancialBatch } from '../../../src/modules/financial-normalization/normalize-financial-batch';
import { registerReviewedAnnualIncome } from '../../../src/modules/financials/annual-income-review';
import { backfillFinancialPeriods, createFinancialService } from '../../../src/modules/financials/financial.service';
import { createSourceService } from '../../../src/modules/sources/source.service';
import { loadFinancialPeriodReview, planFinancialPeriods } from '../../../src/modules/financials/financial-period-review';
import { financialQuery } from '../../../src/modules/financials/financial.schema';
import { accountingFilingUrl, financialPeriodRow, fixtureFilingUrl, writeAccountingReview, writePeriodReview } from '../../fixtures/financial-period-review';

const run = randomUUID().slice(0, 6).toUpperCase();
const mtn = `FXMTN${run}`;
const zenith = `FXZEN${run}`;
const gtco = `FXGTCO${run}`;
const guinness = `FXGB${run}`;
const transition = `FXGT${run}`;
const legacy = `FXBACK${run}`;
const accountingTicker = `FXACC${run}`;
const operatorTicker = `FXREV${run}`;
let directory: string;

beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'stockbuddy-period-'));
    await writePeriodReview(directory, mtn);
    await writePeriodReview(directory, zenith);
    await writePeriodReview(directory, gtco);
    await writePeriodReview(directory, guinness, 'JUNE');
    await writePeriodReview(directory, transition, 'TRANSITION');
    await writePeriodReview(directory, legacy);
    await writeAccountingReview(directory, accountingTicker);
    vi.stubEnv('FINANCIAL_PERIOD_REVIEW_DIR', directory);
});

afterAll(async () => {
    vi.unstubAllEnvs();
    if (directory) await rm(directory, { recursive: true, force: true });
});

it('opens the reviewed PDF and distinguishes matching cells from ambiguous periods', async () => {
    const result = await resolve(gtco, [financialPeriodRow(gtco, 'Dec-2025', '130'),
        financialPeriodRow(gtco, 'Dec-2025', '35'), financialPeriodRow(gtco, 'Dec-2025', '75', 'Gross Profit'),
        financialPeriodRow(gtco, 'Dec-2025', '131'), financialPeriodRow(gtco, 'Dec-2025', '200', 'Total Assets', 'balance')]);
    expect(result.unreadableFilings).toBe(0);
    expect(result.resolved.map(({ draft }) => draft)).toMatchObject([
        { periodType: 'FY', periodStart: new Date('2025-01-01'), periodEnd: new Date('2025-12-31'),
            periodEvidence: { method: 'FILING_CELL' }, sourcePageNumber: 1 },
        { periodType: 'Q4', periodStart: new Date('2025-10-01'), periodEnd: new Date('2025-12-31'),
            periodEvidence: { method: 'FILING_CELL' }, sourcePageNumber: 1 },
        { metricCode: 'TOTAL_ASSETS', periodType: 'FY', periodStart: null, periodEnd: new Date('2025-12-31'),
            periodEvidence: { method: 'FILING_CELL' }, sourcePageNumber: 1 }
    ]);
    expect(result.unresolved.map(({ value }) => value)).toEqual(['75000', '131000']);
});

it('uses the audited year and distinguishes a fiscal quarter, year-to-date, closing balance, and transition', async () => {
    const interim = await resolve(mtn, ['3 months ended 30 Sept 2025', '9 months ended 30 Sept 2025']
        .map((label) => financialPeriodRow(mtn, label, '100')));
    expect(interim.resolved.map(({ draft }) => draft)).toMatchObject([
        { periodStart: new Date('2025-07-01'), periodType: 'Q3', cumulative: false },
        { periodStart: new Date('2025-01-01'), periodType: 'Q3', cumulative: true }
    ]);

    const nonDecember = await resolve(guinness, [financialPeriodRow(guinness, '3 Months 30 September 2024', '100'),
        financialPeriodRow(guinness, '30 June 2025', '200', 'Total Assets', 'balance')]);
    expect(nonDecember.resolved.map(({ draft }) => draft)).toMatchObject([
        { fiscalYear: 2025, periodType: 'Q1', periodStart: new Date('2024-07-01'),
            periodEvidence: { calendar: { continuity: { page: 1 } } } },
        { fiscalYear: 2025, periodType: 'FY', periodStart: null, periodEnd: new Date('2025-06-30') }
    ]);

    const changed = await resolve(transition, [financialPeriodRow(transition, '18 months ended 31 December 2025', '130')]);
    expect(changed.resolved[0].draft).toMatchObject({ periodType: 'UNKNOWN', periodStart: new Date('2024-07-01'),
        periodEnd: new Date('2025-12-31'), periodEvidence: { calendar: { kind: 'TRANSITION' } } });
});

it('checks explicit provider dates against both the calendar and the stated duration', async () => {
    const row = { ...financialPeriodRow(mtn, '3 months ended 31 December 2025', '100'), periodEnd: '2025-12-31' };
    const result = await resolve(mtn, [{ ...row, periodStart: '2025-10-01' }, { ...row, periodStart: '2025-01-01' }]);
    expect(result.resolved.map(({ draft }) => draft)).toMatchObject([
        { periodType: 'Q4', periodStart: new Date('2025-10-01'), periodEvidence: { method: 'PROVIDER_DATES' } }
    ]);
    expect(result.unresolved).toHaveLength(1);
});

/** Exercise the same batch normalizer and review planner as the live importer. */
async function resolve(ticker: string, rows: (ReturnType<typeof financialPeriodRow> & { periodStart?: string; periodEnd?: string })[]) {
    const review = await loadFinancialPeriodReview(ticker);
    if (!review) throw new Error('Fixture period review is missing');
    const query = financialQuery.parse({});
    const { drafts } = normalizeFinancialBatch(tickerngFinancialResponse.parse(rows),
        { companyId: ticker, selection: query, reviewPeriods: true });
    return planFinancialPeriods(review, drafts);
}

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('financial period import and review', () => {
    let sectorId: string;
    const companies = new Map<string, string>();
    const rows = new Map([
        [mtn, [financialPeriodRow(mtn, '12 months ended 31 Dec 2025', '130')]],
        [zenith, [financialPeriodRow(zenith, '12 Months 31 December 2025', '130'),
            financialPeriodRow(zenith, '12 Months 31 December 2025', '65', 'Gross Profit')]],
        [gtco, [financialPeriodRow(gtco, 'Dec-2025', '130'), financialPeriodRow(gtco, 'Dec-2025', '75', 'Gross Profit'),
            financialPeriodRow(gtco, 'Dec-2025', '200', 'Total Assets', 'balance')]],
        [guinness, [financialPeriodRow(guinness, '3 Months 30 September 2024', '20'),
            financialPeriodRow(guinness, '12 Months 30 June 2025', '130')]],
        [legacy, [financialPeriodRow(legacy, 'Dec-2025', '130')]],
        [accountingTicker, accountingRows()],
        [operatorTicker, [financialPeriodRow(operatorTicker, 'Dec-2025', '85000', 'Profit for the year')]]
    ]);

    beforeAll(async () => {
        sectorId = (await prisma.sector.create({ data: { name: run, normalizedName: run.toLowerCase() } })).id;
        for (const ticker of rows.keys()) {
            const company = await prisma.company.create({ data: { ticker, sectorId, exchange: 'NGX', name: ticker,
                normalizedName: ticker.toLowerCase(), lastSyncedAt: new Date() } });
            companies.set(ticker, company.id);
        }
    });

    afterAll(async () => {
        if (!sectorId) return;
        const companyId = { in: [...companies.values()] };
        await prisma.financialMetric.deleteMany({ where: { companyId } });
        await prisma.sourceDocument.deleteMany({ where: { companyId } });
        await prisma.company.deleteMany({ where: { sectorId } });
        await prisma.sector.delete({ where: { id: sectorId } });
        await prisma.$disconnect();
    });

    it.each([mtn, zenith, gtco, guinness])('imports %s and reads its saved periods through the normal endpoint', async (ticker) => {
        const lookup = vi.fn(async () => rows.get(ticker));
        const api = request(createApp({ enableAuth: false, financialsLookup: lookup, filingsLookup: async () => ({ symbol: ticker,
            count: 0, filings: [] }) }));
        const path = `/api/v1/stocks/${ticker}`;
        const response = await api.get(`${path}/financials?year=2025`).expect(200);
        expect(response.body.data.metrics).toEqual(expect.arrayContaining([expect.objectContaining({
            metricCode: 'REVENUE', periodType: 'FY', value: '130000', sourceDocument: expect.objectContaining({ pageNumber: 1 })
        })]));
        if (ticker === gtco) expect(response.body.data.metrics).toEqual(expect.arrayContaining([expect.objectContaining({
            metricCode: 'GROSS_PROFIT', periodStatus: 'PERIOD_UNCONFIRMED', periodStart: null, periodEnd: null
        })]));
        if (ticker === guinness) expect(response.body.data.metrics).toEqual(expect.arrayContaining([expect.objectContaining({
            fiscalYear: 2025, periodType: 'Q1', periodStart: '2024-07-01T00:00:00.000Z'
        })]));

        const companyId = companies.get(ticker)!;
        const before = await prisma.financialMetric.count({ where: { companyId } });
        const dryRun = await backfillFinancialPeriods(ticker);
        expect(dryRun).toMatchObject({ mode: 'DRY_RUN', resolvedRows: ticker === mtn ? 1 : 2 });
        const originals = await prisma.financialMetric.findMany({ where: { companyId, periodReviewStatus: 'RESOLVED_ORIGINAL' } });
        expect(originals).toEqual(expect.arrayContaining([expect.objectContaining({
            periodLabel: rows.get(ticker)!.find(({ value }) => value === '130')!.period, periodStart: null, periodEnd: null
        })]));
        expect(await prisma.financialMetric.count({ where: { companyId } })).toBe(before);

        const accepted = await prisma.financialMetric.findFirstOrThrow({
            where: { companyId, metricCode: 'REVENUE', periodType: 'FY', periodReviewStatus: null },
            include: { sourceDocument: true }
        });
        expect(accepted).toMatchObject({
            periodStart: new Date(ticker === guinness ? '2024-07-01' : '2025-01-01'),
            periodEnd: new Date(ticker === guinness ? '2025-06-30' : '2025-12-31'),
            sourcePageNumber: 1,
            sourceDocument: { checksum: expect.any(String), sourceUrl: fixtureFilingUrl },
            periodEvidence: { method: ticker === gtco ? 'FILING_CELL' : 'PROVIDER_LABEL' }
        });
        const cached = await api.get(`${path}/financials?year=2025`).expect(200);
        expect(cached.body.data.metrics).toEqual(response.body.data.metrics);
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it('previews an older stored row, then applies the same resolver idempotently', async () => {
        const companyId = companies.get(legacy)!;
        const batch = tickerngFinancialResponse.parse(rows.get(legacy));
        const { drafts: [original] } = normalizeFinancialBatch(batch, { companyId, selection: financialQuery.parse({}) });
        const { legacyIngestionKey: _legacy, periodEvidence: _evidence, ...draft } = original;
        const raw = await prisma.financialMetric.create({ data: { ...draft, companyId } });

        expect(await backfillFinancialPeriods(legacy)).toMatchObject({ mode: 'DRY_RUN', originalRows: 1, resolvedRows: 1,
            PERIOD_UNCONFIRMED: 0, periods: { '2025:FY': 1 } });
        expect(await prisma.financialMetric.findUnique({ where: { id: raw.id } })).toEqual(raw);
        for (let attempt = 0; attempt < 2; attempt++) await backfillFinancialPeriods(legacy, { apply: true });
        expect(await prisma.financialMetric.count({ where: { companyId } })).toBe(2);
        expect(await prisma.financialMetric.findUnique({ where: { id: raw.id } })).toMatchObject({
            id: raw.id, periodType: 'UNKNOWN', periodStart: null, periodEnd: null, periodReviewStatus: 'RESOLVED_ORIGINAL'
        });
        const api = request(createApp({ enableAuth: false }));
        const { body } = await api.get(`/api/v1/stocks/${legacy}/financials?year=2025`).expect(200);
        expect(body.data.metrics).toEqual([expect.objectContaining({ metricCode: 'REVENUE', periodEnd: '2025-12-31T00:00:00.000Z' })]);
    });

    it('diagnoses stored undated data, then refreshes EPS, ownership evidence, and banking inputs', async () => {
        const companyId = companies.get(accountingTicker)!;
        const providerRows = rows.get(accountingTicker)!;
        const query = financialQuery.parse({});
        const assetBatch = tickerngFinancialResponse.parse(providerRows.filter(({ lineItem }) => lineItem === 'Total Assets'));
        const { drafts } = normalizeFinancialBatch(assetBatch, { companyId, selection: query });
        await prisma.financialMetric.createMany({ data: drafts.map(({ legacyIngestionKey: _key, periodEvidence: _evidence, ...row }) =>
            ({ ...row, companyId })) });
        const lookup = vi.fn(async () => providerRows);
        const filingsLookup = async () => ({ symbol: accountingTicker, count: 0, filings: [] });
        const api = request(createApp({ enableAuth: false, financialsLookup: lookup, filingsLookup }));
        const path = `/api/v1/stocks/${accountingTicker}`;
        const before = await api.get(`${path}/financials?year=2025`).expect(200);
        expect(before.body.data.metrics).toEqual([expect.objectContaining({ metricCode: 'TOTAL_ASSETS', periodEnd: null })]);

        const preview = await backfillFinancialPeriods(accountingTicker);
        expect(preview).toMatchObject({ mode: 'DRY_RUN', resolvedRows: 2, metrics: { TOTAL_ASSETS: { resolved: 2, unresolved: 0 } } });
        expect(await prisma.financialMetric.count({ where: { companyId, periodType: 'FY' } })).toBe(0);
        const financials = createFinancialService({ sourceService: createSourceService(filingsLookup), lookup });
        await financials.refresh(accountingTicker, query);
        await financials.refresh(accountingTicker, query);
        expect(lookup).toHaveBeenCalledTimes(2);
        expect(await prisma.financialMetric.count({ where: { companyId, fiscalYear: 2020 } })).toBe(1);
        expect(await prisma.financialMetric.count({ where: { companyId, fiscalYear: 2025, periodType: 'FY', metricCode: 'BASIC_EPS' } })).toBe(1);

        const { body } = await api.get(`${path}/financials?year=2025`).expect(200);
        expect(body.data.metrics).toEqual(expect.arrayContaining([
            expect.objectContaining({ metricCode: 'TOTAL_ASSETS', value: '1200000', periodEnd: '2025-12-31T00:00:00.000Z' }),
            expect.objectContaining({ metricCode: 'BASIC_EPS', value: '3', sourceDocument: { id: expect.any(String),
                title: expect.any(String), sourceUrl: accountingFilingUrl, pageNumber: 1, reportingPeriod: '2025' } }),
            expect.objectContaining({ metricCode: 'DILUTED_EPS', value: '2.7' }),
            expect.objectContaining({ metricCode: 'NET_INTEREST_INCOME', value: '120000' })
        ]));
        const eps = await prisma.financialMetric.findFirstOrThrow({
            where: { companyId, metricCode: 'BASIC_EPS', fiscalYear: 2025, periodType: 'FY' }
        });
        expect(eps.periodEvidence).toMatchObject({ accounting: { earningsPerShare: {
            basisKey: 'Synthetic comparable ordinary share basis', source: { originalUrl: accountingFilingUrl, page: 1 }
        } } });
    });

    it('registers a reviewed annual profit separately from the original provider figure', async () => {
        const companyId = companies.get(operatorTicker)!;
        const filingsLookup = async () => ({ symbol: operatorTicker, count: 0, filings: [] });
        const api = request(createApp({ enableAuth: false, financialsLookup: async () => rows.get(operatorTicker), filingsLookup }));
        const path = `/api/v1/stocks/${operatorTicker}/financials?year=2025`;
        await api.get(path).expect(200);
        const column = { fiscalYear: 2025, providerPeriodLabel: 'Dec-2025', periodStart: '2025-01-01', periodEnd: '2025-12-31',
            profitInNairaThousands: '85000', incomeStatementPage: 1, openingBalancePage: 2 };
        const review = { ticker: operatorTicker, columns: [column], source: {
            title: 'Synthetic verified annual report', publisher: 'Stock Buddy test', documentType: 'annual',
            reportingPeriod: '2025', sourceUrl: fixtureFilingUrl
        } };
        await expect(registerReviewedAnnualIncome({ ...review, columns: [{ ...column, profitInNairaThousands: '99999' }] }, true))
            .rejects.toMatchObject({ errorCode: 'CONFLICT' });
        const saved = await registerReviewedAnnualIncome(review, true);
        expect(await registerReviewedAnnualIncome(review, true)).toEqual(saved);
        const { body } = await api.get(path).expect(200);
        expect(body.data.metrics).toEqual(expect.arrayContaining([
            expect.objectContaining({ metricCode: 'NET_INCOME', value: '85000000', verificationStatus: 'VERIFIED',
                periodStart: '2025-01-01T00:00:00.000Z', sourceDocument: expect.objectContaining({ id: saved.sourceDocumentId, pageNumber: 1 }) }),
            expect.objectContaining({ metricCode: 'NET_INCOME', value: '85000000', periodStart: null, extractionOrigin: 'PROVIDER_SUPPLIED' })
        ]));
        expect(await prisma.financialMetric.count({ where: { companyId } })).toBe(2);
    });
});

/** Exercise the exact provider labels and source-row formats that previously hid eligible accounting inputs. */
function accountingRows() {
    const lines = [
        ['profit_after_tax', 'Profit for the year', '110', '100', 'income', 'NGN thousand'],
        ['net_interest_income', 'Net interest income', '120', '100', 'income', 'NGN thousand'],
        ['unclassified', 'Equity holders of the parent entity', '100', '90', 'income', 'NGN thousand'],
        ['unclassified', 'Basic', '3', '2', 'income', 'N/share'],
        ['eps_diluted', 'Diluted', '2.70', '1.80', 'income', 'N/share'],
        ['Total Assets', 'Total Assets', '1200', '1000', 'balance', 'NGN thousand'],
        ['Total Equity', 'Total Equity', '550', '500', 'balance', 'NGN thousand'],
        ['unclassified', 'Non-controlling interests in equity', '50', '40', 'balance', 'NGN thousand'],
        ['Ordinary shareholders equity', 'Ordinary shareholders equity', '', '450', 'balance', 'NGN thousand']
    ];
    return [...lines.flatMap(([lineItem, label, current, previous, statement, unit]) => [current, previous].flatMap((value, index) => {
        if (!value) return [];
        const period = `Dec-${2025 - index}`;
        return [{ ...financialPeriodRow(accountingTicker, period, value, lineItem, statement), unit,
            source: { url: accountingFilingUrl, page: 1, row: `${label}  |  Group ${period}: ${value}` } }];
    })), financialPeriodRow(accountingTicker, 'Dec-2020', '77')];
}
