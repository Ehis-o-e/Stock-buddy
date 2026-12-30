import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTickerngFinancialHistoryLookup } from '../../../src/integrations/tickerng/tickerng.client';
import { createHistoricalFinancialIngestion } from '../../../src/modules/financials/historical-financial-ingestion';

const scope = 'group' as const;
const preview = { scope, mode: 'preview' } as const;
const store = { scope, mode: 'store' } as const;
const refresh = { ...store, refresh: true };
const ticker = 'PHTEST';
const rawRow = `{
    "lineItem":"unknown_metric", "label":"  Original label  ", "value":9007199254740993.1200, "unit":"N?",
    "period":"col 1", "statement":"income", "scope":"group", "checks":"restated",
    "source":{"sourceUrl":"https://example.com/report.pdf", "page":12, "fiscalYear":2025, "kind":"q4",
    "filingId":"report-edition-1", "rowText":${JSON.stringify('é'.repeat(550))}}
}`;

/** Build the unpaginated envelope observed in the audit, with a literal JSON row for precision tests. */
function batch({ symbol = ticker, row = rawRow, extra = {} }: { symbol?: string; row?: string; extra?: object } = {}) {
    const count = row ? 1 : 0;
    const metadata = JSON.stringify({ symbol, scope, statement: 'all', available: count > 0,
        status: count ? 'ok' : 'no_fundamentals', totalItems: count, checkedCount: 0, unverifiedCount: count,
        asOf: '2026-10-30', dataVersion: 'edition-1', ...extra });
    return `${metadata.slice(0, -1)}, "items": [${row}]}\n`;
}

describe('TickerNG historical capture', () => {
    it('requests all raw lines once and returns the exact decoded bytes', async () => {
        const payload = batch();
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(new Response(payload));
        const result = await createTickerngFinancialHistoryLookup('test-key', fetchApi)(ticker, scope);

        expect(Buffer.from(result.bytes).equals(Buffer.from(payload))).toBe(true);
        expect(result).toMatchObject({ rowCount: 1, asOf: '2026-10-30', dataVersion: 'edition-1' });
        expect(fetchApi).toHaveBeenCalledTimes(1);
        const [url] = fetchApi.mock.calls[0];
        expect(new URL(String(url)).search).toBe('?statement=all&scope=group&includeUnverified=true');
    });

    it('shares concurrent previews and returns confirmed no data without exposing response bytes', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(new Response(batch({ row: '' })));
        const capture = createHistoricalFinancialIngestion({ lookup: createTickerngFinancialHistoryLookup('test-key', fetchApi) });

        const results = await Promise.all([capture(ticker, preview), capture(ticker, preview)]);
        expect(fetchApi).toHaveBeenCalledTimes(1);
        expect(results).toEqual(Array(2).fill({ mode: 'preview', rowCount: 0, outcome: 'no_data', retrievedAt: expect.any(Date) }));
    });

    it('blocks a storage request without provider permission before calling TickerNG', async () => {
        const lookup = vi.fn();
        const capture = createHistoricalFinancialIngestion({ lookup });

        await expect(capture(ticker, store)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
        expect(lookup).not.toHaveBeenCalled();
    });

    it.each([
        { response: () => new Response(batch({ extra: { totalItems: 2 } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { totalItems: undefined } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { checkedCount: 1 } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { pagination: { next: 'cursor' } } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { nextCursor: 'cursor' } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { truncated: true } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch(), { status: 206 }), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch(), { headers: { Link: '<https://example.com/page2>; rel="next"' } }),
            code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ extra: { available: false } })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ symbol: 'OTHER' })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ row: rawRow.replace('"group"', '"company"') })), code: 'INVALID_RESPONSE' },
        { response: () => new Response(batch({ row: '{}' })), code: 'INVALID_RESPONSE' },
        { response: () => new Response('[]'), code: 'INVALID_RESPONSE' },
        { response: () => new Response('{"secret-marker": invalid}'), code: 'INVALID_RESPONSE' },
        { response: () => new Response(null, { status: 429 }), code: 'RATE_LIMITED' },
        { response: () => new Response(null, { status: 404 }), code: 'UNAVAILABLE' },
        { response: () => new Response(null, { status: 502 }), code: 'UNAVAILABLE' }
    ])('reports $code for failed or incomplete history', async ({ response, code }) => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(response());
        const capture = createHistoricalFinancialIngestion({ lookup: createTickerngFinancialHistoryLookup('test-key', fetchApi) });
        const result = capture(ticker, preview);

        await expect(result).rejects.toMatchObject({ errorCode: 'FINANCIAL_PROVIDER_' + code });
        await expect(result).rejects.not.toThrow('secret-marker');
        expect(fetchApi).toHaveBeenCalledTimes(1);
    });

    it('reports a provider timeout separately from an empty response', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
        try {
            const fetchApi = vi.fn<typeof fetch>().mockRejectedValue(new Error('Internal request detail'));
            const lookup = createTickerngFinancialHistoryLookup('test-key', fetchApi);
            await expect(lookup(ticker, scope)).rejects.toMatchObject({ errorCode: 'FINANCIAL_PROVIDER_TIMEOUT' });
        } finally {
            timeout.mockRestore();
        }
    });
});

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('historical capture persistence', () => {
    let db: import('@prisma/client').PrismaClient;
    let sectorId: string;
    let companyId: string;
    const symbol = ('PH' + randomUUID().slice(0, 6)).toUpperCase();

    beforeAll(async () => {
        const { createPrismaClient } = await import('@app-core/db');
        db = createPrismaClient([]);
        const sector = await db.sector.create({ data: { name: symbol, normalizedName: symbol.toLowerCase() } });
        sectorId = sector.id;
        const company = await db.company.create({ data: {
            sectorId, exchange: 'NGX', ticker: symbol, name: symbol, normalizedName: symbol.toLowerCase(), lastSyncedAt: new Date()
        } });
        companyId = company.id;
    });

    afterAll(async () => {
        if (!db) return;
        try {
            if (companyId) {
                await db.tickerngFinancialCapture.deleteMany({ where: { companyId } });
                await db.company.delete({ where: { id: companyId } });
            }
            if (sectorId) await db.sector.delete({ where: { id: sectorId } });
        } finally {
            await db.$disconnect();
        }
    });

    it('deduplicates replays, keeps earlier bytes and retrieval bounds, and reuses complete responses after failures', async () => {
        const original = batch({ symbol });
        const revised = batch({ symbol, row: rawRow.replace('9007199254740993.1200', '9007199254740994.1200') });
        let payload = original;
        const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => new Response(payload));
        const lookup = createTickerngFinancialHistoryLookup('test-key', fetchApi);
        const retention = { db, retentionReference: 'Synthetic fixture permission' };
        const capture = createHistoricalFinancialIngestion({ lookup, store: retention });
        const independentCapture = createHistoricalFinancialIngestion({ lookup, store: retention });

        const [first, replay] = await Promise.all([capture(symbol, store), independentCapture(symbol, refresh)]);
        const archived = await db.tickerngFinancialCapture.findFirstOrThrow({ where: { companyId } });
        expect(first).toMatchObject({ mode: 'stored', captureId: archived.id });
        expect(replay).toMatchObject({ mode: 'stored', captureId: archived.id });
        expect(Buffer.from(archived.payload).equals(Buffer.from(original))).toBe(true);
        expect(await db.tickerngFinancialCapture.count({ where: { companyId } })).toBe(1);
        await expect(capture(symbol, store)).resolves.toMatchObject({ mode: 'cached', captureId: archived.id });
        expect(fetchApi).toHaveBeenCalledTimes(2);

        await capture(symbol, refresh);
        const seenAgain = await db.tickerngFinancialCapture.findUniqueOrThrow({ where: { id: archived.id } });
        expect(seenAgain.firstRetrievedAt).toEqual(archived.firstRetrievedAt);
        expect(seenAgain.lastRetrievedAt.getTime()).toBeGreaterThan(archived.lastRetrievedAt.getTime());

        payload = revised;
        await capture(symbol, refresh);
        const revisions = await db.tickerngFinancialCapture.findMany({ where: { companyId }, orderBy: { firstRetrievedAt: 'asc' } });
        expect(revisions.map(({ payload: bytes }) => Buffer.from(bytes).toString())).toEqual([original, revised]);

        payload = batch({ symbol, extra: { totalItems: 10 } });
        await expect(capture(symbol, refresh)).rejects.toMatchObject({ errorCode: 'FINANCIAL_PROVIDER_INVALID_RESPONSE' });
        fetchApi.mockRejectedValueOnce(new Error('Connection failed'));
        await expect(capture(symbol, refresh)).rejects.toMatchObject({ errorCode: 'FINANCIAL_PROVIDER_UNAVAILABLE' });
        expect(await db.tickerngFinancialCapture.count({ where: { companyId } })).toBe(2);
        await expect(capture(symbol, store)).resolves.toMatchObject({ mode: 'cached', captureId: revisions[1].id,
            lastRetrievedAt: revisions[1].lastRetrievedAt });

        payload = batch({ symbol, row: '' });
        const empty = await capture(symbol, refresh);
        const calls = fetchApi.mock.calls.length;
        expect(empty).toMatchObject({ mode: 'stored', outcome: 'no_data' });
        await expect(capture(symbol, store)).resolves.toMatchObject({ mode: 'cached', outcome: 'no_data' });
        expect(fetchApi).toHaveBeenCalledTimes(calls);

        payload = batch({ symbol, row: rawRow.replace('"group"', '"company"'), extra: { scope: 'company' } });
        await expect(capture(symbol, { ...store, scope: 'company' })).resolves.toMatchObject({ mode: 'stored', outcome: 'data' });
        expect(fetchApi).toHaveBeenCalledTimes(calls + 1);
    });
});
