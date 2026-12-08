import { describe, expect, it, vi } from 'vitest';
import { createTickerngFinancialsLookup } from '../../../src/integrations/tickerng/tickerng.client';

describe('TickerNG financials adapter', () => {
    it('blocks live financial storage until the explicit permission flag is enabled', async () => {
        const fetchApi = vi.fn<typeof fetch>();
        const lookup = createTickerngFinancialsLookup('test-only-key', false, fetchApi);

        await expect(lookup('MTNN', {
            statement: 'all', scope: 'group', includeUnverified: true
        })).rejects.toMatchObject({ errorCode: 'FINANCIAL_PROVIDER_UNAVAILABLE' });
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('uses the documented financials endpoint and query parameters', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json([
            { symbol: 'MTNN', lineItem: 'revenue', value: '3500', unit: 'NGN million' }
        ]));
        const lookup = createTickerngFinancialsLookup('test-only-key', true, fetchApi);

        await expect(lookup('MTNN', {
            statement: 'all', scope: 'group', period: '2025', includeUnverified: true
        })).resolves.toEqual([
            { symbol: 'MTNN', lineItem: 'revenue', value: '3500', unit: 'NGN million' }
        ]);

        expect(fetchApi).toHaveBeenCalledTimes(1);
        const [url, options] = fetchApi.mock.calls[0];
        const requestUrl = new URL(String(url));
        expect(requestUrl.origin).toBe('https://www.tickerng.com');
        expect(requestUrl.pathname).toBe('/api/v1/companies/MTNN/financials');
        expect(requestUrl.searchParams.get('statement')).toBe('all');
        expect(requestUrl.searchParams.get('period')).toBe('2025');
        expect(requestUrl.searchParams.get('scope')).toBe('group');
        expect(requestUrl.searchParams.get('includeUnverified')).toBe('true');
        expect(options).toMatchObject({
            headers: { Authorization: 'Bearer test-only-key', Accept: 'application/json' },
            redirect: 'error'
        });
    });
});
