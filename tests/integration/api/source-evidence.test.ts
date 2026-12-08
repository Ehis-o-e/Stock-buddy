import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { createTickerngFilingsLookup } from '../../../src/integrations/tickerng/tickerng.client';
import { listPassages } from '../../../src/modules/sources/source.repository';
import { createSourceService, importTickerngEvidence, processPdf, registerDocument } from '../../../src/modules/sources/source.service';

const label = randomUUID().slice(0, 8).toUpperCase();
const discoveryTicker = 'FXSRC' + label;
const operatorTicker = 'FXPDF' + label;
const failureTicker = 'FXERR' + label;
const emptyTicker = 'FXEMPTY' + label;
const missingTicker = 'FXMISSING' + label;
const tickers = [discoveryTicker, operatorTicker, failureTicker, emptyTicker];
const sourceUrl = 'https://doclib.ngxgroup.com/synthetic-report.pdf';
const permission = { process: true, retainExcerpts: true };
const companyProvider = vi.fn(async () => [{
    ticker: missingTicker, name: 'Missing issuer', sector: label, verifiedAliases: [], source: 'TICKERNG' as const
}]);

it('maps a TickerNG request deadline to a sanitized timeout', async () => {
    const fetchApi = vi.fn<typeof fetch>().mockImplementation((_url, options) =>
        new Promise((_resolve, reject) =>
            options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })));
    const lookup = createTickerngFilingsLookup('test-only-key', true, fetchApi);
    // AbortSignal's timer is unref'd in Node, so keep the test process alive for the deadline.
    const shortDeadline = AbortSignal.timeout(50);
    const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(shortDeadline);
    const guard = setTimeout(() => undefined, 500);
    try {
        await expect(lookup(failureTicker)).rejects.toMatchObject({
            errorCode: 'SOURCE_PROVIDER_TIMEOUT', message: 'TickerNG lookup timed out'
        });
        expect(deadline).toHaveBeenCalledWith(15_000);
    } finally {
        deadline.mockRestore();
        clearTimeout(guard);
    }
});

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('Source & Evidence', () => {
    let sectorId: string;
    let pdf: Buffer;

    beforeAll(async () => {
        pdf = await readFile(new URL('../../fixtures/synthetic-annual-report.pdf', import.meta.url));
        const sector = await prisma.sector.create({ data: { name: label, normalizedName: label.toLowerCase() } });
        sectorId = sector.id;
        await prisma.company.createMany({ data: tickers.map((ticker) => ({
            name: ticker, normalizedName: ticker.toLowerCase(), ticker, exchange: 'NGX', sectorId, lastSyncedAt: new Date()
        })) });
    });

    afterAll(async () => {
        if (!sectorId) return;
        const company = { sectorId };
        await prisma.sourcePassage.deleteMany({ where: { sourceDocument: { company } } });
        await prisma.sourceDocument.deleteMany({ where: { company } });
        await prisma.company.deleteMany({ where: company });
        await prisma.sector.delete({ where: { id: sectorId } });
        await prisma.$disconnect();
    });

    it('stores validated filings against the right company and reuses them across pagination and refresh', async () => {
        const checksum = createHash('sha256').update(pdf).digest('hex');
        const filings = [
            { id: 'fixture-2025', title: 'Synthetic report', kind: 'annual', fiscalYear: 2025,
                filedAt: '2026-01-02', sourceUrl, sha256: checksum },
            { id: 'fixture-2024', title: 'Synthetic report', kind: 'annual', fiscalYear: 2024,
                filedAt: null, sourceUrl: 'https://doclib.ngxgroup.com/synthetic-2024.pdf' }
        ];
        const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () =>
            Response.json({ symbol: discoveryTicker, count: filings.length, filings }));
        const filingsLookup = createTickerngFilingsLookup('test-only-key', true, fetchApi);
        const api = request(createApp({ enableAuth: false, companyProvider, filingsLookup }));
        const path = '/api/v1/stocks/' + discoveryTicker + '/documents';
        const first = await api.get(path).query({ limit: 1 }).expect(200);
        const second = await api.get(path).query({ limit: 1, offset: first.body.data.nextOffset }).expect(200);
        expect(first.body.data.nextOffset).toBe(1);
        expect(second.body.data.nextOffset).toBeNull();
        expect(fetchApi).toHaveBeenCalledTimes(1);
        expect(fetchApi.mock.calls[0]).toMatchObject([
            'https://www.tickerng.com/api/v1/companies/' + discoveryTicker + '/filings',
            { headers: { Authorization: 'Bearer test-only-key' }, redirect: 'error' }
        ]);
        const company = await prisma.company.findFirstOrThrow({ where: { ticker: discoveryTicker } });
        const documents = [...first.body.data.documents, ...second.body.data.documents];
        const current = documents.find((document) => document.externalId === 'fixture-2025');
        expect(current).toMatchObject({ companyId: company.id, sourceUrl, checksum, provider: 'TICKERNG',
            publisher: 'Nigerian Exchange (NGX)', publishedAt: '2026-01-02T00:00:00.000Z', reportingPeriod: '2025' });
        expect(documents.find((document) => document.externalId === 'fixture-2024')).toMatchObject({
            publishedAt: null, checksum: null, reportingPeriod: '2024'
        });
        const older = await importTickerngEvidence(current.id, checksum, [
            { content: 'Verbatim synthetic fixture excerpt' }, { content: 'Verbatim synthetic fixture excerpt' }
        ], true);
        expect(older).toMatchObject([{ pageNumber: null, extractionOrigin: 'TICKERNG_PROVIDED_EVIDENCE',
            verificationStatus: 'UNVERIFIED' }]);
        expect(older).toHaveLength(1);

        const source = createSourceService(filingsLookup);
        await source.refresh(discoveryTicker);
        expect(await prisma.sourceDocument.count({ where: { companyId: company.id } })).toBe(2);
        filings[0].sha256 = 'b'.repeat(64);
        await source.refresh(discoveryTicker);
        expect(await prisma.sourceDocument.count({ where: { companyId: company.id } })).toBe(3);
        expect(await listPassages(current.id, 'TICKERNG_PROVIDED_EVIDENCE')).toEqual(older);
        const detail = await api.get('/api/v1/documents/' + current.id).expect(200);
        expect(detail.body.data).toMatchObject({ id: current.id, sourceUrl, checksum });
        expect(detail.text).not.toContain(older[0].content);
        expect(detail.text).not.toContain('test-only-key');
        await api.get('/api/v1/documents/' + current.id + '/passages').expect(404);
        await api.get(path).query({ limit: 51 }).expect(400);
        const requestsBeforeMissing = fetchApi.mock.calls.length;
        await api.get('/api/v1/stocks/' + missingTicker + '/documents').expect(404);
        expect(fetchApi).toHaveBeenCalledTimes(requestsBeforeMissing);
        expect(companyProvider).not.toHaveBeenCalled();
    });

    it('distinguishes restrictions, provider failures, malformed responses and confirmed empty indexes', async () => {
        const fetchApi = vi.fn<typeof fetch>();
        const path = '/api/v1/stocks/' + failureTicker + '/documents';
        const disabled = request(createApp({ enableAuth: false, filingsLookup: createTickerngFilingsLookup('secret', false, fetchApi) }));
        await disabled.get(path).expect(503).expect(/SOURCE_PROVIDER_UNAVAILABLE/);
        expect(fetchApi).not.toHaveBeenCalled();

        fetchApi.mockResolvedValueOnce(new Response('secret', { status: 429 }))
            .mockRejectedValueOnce(new Error('secret'))
            .mockResolvedValueOnce(Response.json({ symbol: discoveryTicker, count: 0, filings: [] }))
            .mockResolvedValueOnce(Response.json({ symbol: emptyTicker, count: 0, filings: [] }));
        const api = request(createApp({ enableAuth: false, filingsLookup: createTickerngFilingsLookup('secret', true, fetchApi) }));
        await api.get(path).expect(503).expect(/SOURCE_PROVIDER_RATE_LIMITED/);
        const failure = await api.get(path).expect(503).expect(/SOURCE_PROVIDER_UNAVAILABLE/);
        expect(failure.text).not.toContain('secret');
        await api.get(path).expect(502).expect(/SOURCE_PROVIDER_INVALID_RESPONSE/);
        const emptyPath = '/api/v1/stocks/' + emptyTicker + '/documents';
        await api.get(emptyPath).expect(200).expect(({ body }) =>
            expect(body.data).toEqual({ documents: [], nextOffset: null }));
        await api.get(emptyPath).expect(200);
        expect(fetchApi).toHaveBeenCalledTimes(4);
    });

    it('extracts permitted supplied PDFs by physical page and preserves evidence from changed bytes', async () => {
        const fetchPdf = vi.fn<typeof fetch>();
        const original = await registerDocument(operatorTicker, {
            title: 'Synthetic operator report', publisher: 'Stock Buddy test', documentType: 'annual',
            sourceUrl: 'https://example.invalid/annual.pdf', reportingPeriod: '2025'
        }, true);
        const input = { id: original.id, permission, pdf };
        const first = await processPdf(input, fetchPdf);
        expect(first.document).toMatchObject({ id: original.id, ingestionStatus: 'EXTRACTED' });
        expect(first.passages).toMatchObject([
            { content: 'Revenue for 2025 was NGN 100 million.', pageNumber: 2,
                extractionOrigin: 'INDEPENDENT_PDF_EXTRACTION', verificationStatus: 'UNVERIFIED' },
            { content: 'Total assets were NGN 250 million.', pageNumber: 3 }
        ]);
        expect(await processPdf(input, fetchPdf)).toEqual(first);
        const revised = Buffer.from(pdf.toString('ascii').replace('NGN 100 million', 'NGN 120 million'), 'ascii');
        await expect(processPdf({ ...input, pdf: revised })).rejects.toMatchObject({ errorCode: 'CONFLICT' });
        const second = await processPdf({ ...input, pdf: revised, acceptRevision: true });
        expect(second.document.id).not.toBe(original.id);
        expect(second.passages[0]).toMatchObject({ content: 'Revenue for 2025 was NGN 120 million.', pageNumber: 2 });
        expect(await listPassages(original.id, 'INDEPENDENT_PDF_EXTRACTION')).toEqual(first.passages);
        await expect(processPdf({ ...input, pdf: Buffer.from('invalid') })).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
        await expect(processPdf({ ...input, pdf: Buffer.alloc(10 * 1024 * 1024 + 1) }))
            .rejects.toMatchObject({ errorCode: 'PAYLOAD_TOO_LARGE' });
        await expect(processPdf({ id: original.id, permission }, fetchPdf)).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
        expect(fetchPdf).not.toHaveBeenCalled();
    });

    it('rejects failed, oversized, and wrong-type downloads and keeps credentials off the publisher request', async () => {
        const document = await registerDocument(operatorTicker, {
            title: 'Synthetic download', publisher: 'Stock Buddy test', documentType: 'annual', sourceUrl
        }, true);
        const fetchPdf = vi.fn<typeof fetch>()
            .mockRejectedValueOnce(new TypeError('redirect rejected'))
            .mockResolvedValueOnce(new Response('html', { headers: { 'content-type': 'text/html' } }))
            .mockResolvedValueOnce(new Response(new Uint8Array(10 * 1024 * 1024 + 1), {
                headers: { 'content-type': 'application/pdf' }
            }))
            .mockResolvedValueOnce(new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf' } }));
        const input = { id: document.id, permission };
        await expect(processPdf({ ...input, permission: { ...permission, retainExcerpts: false } }, fetchPdf))
            .rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
        expect(fetchPdf).not.toHaveBeenCalled();
        await expect(processPdf(input, fetchPdf)).rejects.toMatchObject({ errorCode: 'SERVICE_UNAVAILABLE' });
        await expect(processPdf(input, fetchPdf)).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
        await expect(processPdf(input, fetchPdf)).rejects.toMatchObject({ errorCode: 'PAYLOAD_TOO_LARGE' });
        await expect(processPdf(input, fetchPdf)).resolves.toMatchObject({
            document: { id: document.id }, passages: [{ pageNumber: 2 }, { pageNumber: 3 }]
        });
        expect(fetchPdf.mock.calls[0][0].toString()).toBe(sourceUrl);
        expect(fetchPdf.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { Accept: 'application/pdf' } });
        expect(fetchPdf.mock.calls[0][1]?.headers).toEqual({ Accept: 'application/pdf' });
    });
});
