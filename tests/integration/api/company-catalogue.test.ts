import { randomUUID } from 'node:crypto';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';
import { createLiveTickerngProvider } from '../../../src/integrations/tickerng/tickerng.live';

const endpoint = '/api/v1/stocks';
const fixtureId = randomUUID().slice(0, 8);
const sectorName = 'Fixture Catalogue ' + fixtureId;
const localTicker = 'FXLOCAL' + fixtureId.toUpperCase();
const alternateTicker = 'FXSECOND' + fixtureId.toUpperCase();
const remoteTicker = 'FXREMOTE' + fixtureId.toUpperCase();
const fuzzyTicker = 'FXAURORA' + fixtureId.toUpperCase();

describe.skipIf(process.env.RUN_DB_TESTS !== 'true')('Company Catalogue', () => {
    afterAll(async () => {
        try {
            await prisma.company.deleteMany({
                where: { ticker: { in: [localTicker, alternateTicker, remoteTicker, fuzzyTicker] } }
            });
            await prisma.sector.deleteMany({ where: { name: sectorName, companies: { none: {} } } });
        } finally {
            await prisma.$disconnect();
        }
    });

    it('returns the stored company name and ID without calling the provider', async () => {
        const name = 'Fictional Local Research ' + fixtureId;
        const sector = await prisma.sector.create({
            data: { name: sectorName, normalizedName: sectorName.toLowerCase() }
        });
        const stored = await prisma.company.create({
            data: { name, normalizedName: name.toLowerCase(), ticker: localTicker, exchange: 'NGX',
                sectorId: sector.id, lastSyncedAt: new Date() }
        });
        await prisma.company.create({
            data: { name: name + ' Holdings', normalizedName: name.toLowerCase() + ' holdings',
                ticker: alternateTicker, exchange: 'NGX', sectorId: sector.id, lastSyncedAt: new Date() }
        });
        const provider = vi.fn(async () => []);
        const api = request(createApp({ companyProvider: provider }));
        const result = await api.get(endpoint).query({ query: name, limit: 1 }).expect(200);

        expect(result.body.data.companies[0]).toMatchObject({ id: stored.id, name });
        expect(result.body.data.nextCursor).toBeNull();

        await prisma.company.update({
            where: { exchange_ticker: { exchange: 'NGX', ticker: alternateTicker } },
            data: { name, normalizedName: name.toLowerCase() }
        });
        const first = await api.get(endpoint).query({ query: name, limit: 1, sector: sectorName }).expect(200);
        expect(first.body.data.companies[0]).toMatchObject({ id: stored.id });
        expect(first.body.data.ambiguous).toBe(true);
        const next = await api.get(endpoint).query({ query: name, limit: 1, sector: sectorName,
            cursor: first.body.data.nextCursor }).expect(200);
        expect(next.body.data.companies[0]).toMatchObject({ ticker: alternateTicker });
        expect(next.body.data.ambiguous).toBe(true);
        expect(next.body.data.nextCursor).toBeNull();
        expect(provider).not.toHaveBeenCalled();
    });

    it('looks up a missing company and serves the saved ID on the next request', async () => {
        const name = 'Fictional Provider Research ' + fixtureId;
        const alias = 'Fixture Remote ' + fixtureId;
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            count: 1,
            limit: 50,
            offset: 0,
            companies: [{ symbol: remoteTicker, companyName: name, sector: sectorName, aliases: [alias], listed: true }]
        }));
        const api = request(createApp({ companyProvider: createLiveTickerngProvider('test-only-key', fetchApi) }));

        const first = await api.get(endpoint).query({ query: alias }).expect(200);
        const company = first.body.data.companies[0];
        expect(company).toMatchObject({ id: expect.any(String), name, ticker: remoteTicker, source: 'TICKERNG' });
        const next = await api.get(endpoint + '/' + remoteTicker).expect(200);

        expect(next.body.data).toMatchObject({ id: company.id, name });
        expect(fetchApi).toHaveBeenCalledTimes(1);
        const [url, options] = fetchApi.mock.calls[0];
        expect(new URL(String(url)).searchParams.get('q')).toBe(alias);
        expect(options).toMatchObject({ headers: { Authorization: 'Bearer test-only-key' }, redirect: 'error' });
    });

    it('suggests a saved company when the search contains a typo', async () => {
        const name = 'Fictional Aurora Networks ' + fixtureId;
        const stored = await prisma.company.create({
            data: {
                name, normalizedName: name.toLowerCase(), ticker: fuzzyTicker, exchange: 'NGX',
                lastSyncedAt: new Date(),
                sector: { connectOrCreate: {
                    where: { normalizedName: sectorName.toLowerCase() },
                    create: { name: sectorName, normalizedName: sectorName.toLowerCase() }
                } }
            }
        });
        const api = request(createApp({ companyProvider: async () => [] }));

        const result = await api.get(endpoint).query({ query: 'Aurorra', sector: sectorName }).expect(200);

        expect(result.body.data.companies[0]).toMatchObject({ id: stored.id, name });
    });

    it('distinguishes a confirmed unknown ticker from an unavailable provider', async () => {
        const missing = request(createApp({
            companyProvider: createLiveTickerngProvider('test-only-key', async () => new Response(null, { status: 404 }))
        }));
        const unavailable = request(createApp({
            companyProvider: createLiveTickerngProvider('test-only-key', async () => new Response(null, { status: 503 }))
        }));

        await missing.get(endpoint + '/FXUNKNOWN').expect(404);
        await unavailable.get(endpoint + '/FXUNKNOWN').expect(503);
    });
});
