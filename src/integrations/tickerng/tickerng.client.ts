import { throwAppError } from '@app-core/errors';
import { normalizeName, normalizeTicker } from '../../modules/companies/company-matching';
import type { CompanyProvider, ProviderLookup } from '../../modules/companies/company.types';
import { readBoundedBytes, readBoundedJson } from '../../shared/utils/bounded-json';
import { readTickerngFinancialHistory, type FinancialProviderQuery } from './tickerng-financials.schema';
import { tickerngFixtures } from './tickerng.fixtures';
import { tickerngFixtureResponse } from './tickerng.schema';
import { createLiveTickerngProvider, createTickerngTransport } from './tickerng.live';

type FixtureLookup = (input: ProviderLookup, signal: AbortSignal) => Promise<{ status: number; body?: unknown }>;

async function searchFixtures(input: ProviderLookup) {
    const query = normalizeName(input.value);
    const ticker = normalizeTicker(input.value);
    const companies = tickerngFixtures.filter((company) => input.kind === 'ticker'
        ? company.symbol === ticker
        : company.symbol === ticker || [company.name, ...company.aliases]
            .some((value) => normalizeName(value).includes(query)));

    return { status: input.kind === 'ticker' && !companies.length ? 404 : 200, body: { companies } };
}

async function requestFixture(lookup: FixtureLookup, input: ProviderLookup, timeoutMs: number) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
        return await new Promise<Awaited<ReturnType<FixtureLookup>>>((resolve, reject) => {
            const timeout = () => reject(signal.reason);
            signal.addEventListener('abort', timeout, { once: true });
            Promise.resolve().then(() => lookup(input, signal)).then(resolve, reject)
                .finally(() => signal.removeEventListener('abort', timeout));
        });
    } catch {
        if (signal.aborted) {
            return throwAppError('TickerNG lookup timed out', 'COMPANY_PROVIDER_TIMEOUT');
        }
        return throwAppError('TickerNG lookup is unavailable', 'COMPANY_PROVIDER_UNAVAILABLE');
    }
}

export function createTickerngFixtureProvider(
    lookup: FixtureLookup = searchFixtures, timeoutMs = 2_000
): CompanyProvider {
    return async (input) => {
        const response = await requestFixture(lookup, input, timeoutMs);
        if (input.kind === 'ticker' && response.status === 404) {
            return [];
        }
        if (response.status === 429) {
            return throwAppError('TickerNG lookup is rate limited', 'COMPANY_PROVIDER_RATE_LIMITED');
        }
        if (response.status !== 200) {
            return throwAppError('TickerNG lookup is unavailable', 'COMPANY_PROVIDER_UNAVAILABLE');
        }
        const parsed = tickerngFixtureResponse.safeParse(response.body);
        if (!parsed.success || (input.kind === 'ticker' &&
            (parsed.data.companies.length !== 1 || parsed.data.companies[0].symbol !== normalizeTicker(input.value)))) {
            return throwAppError('TickerNG lookup returned invalid data', 'COMPANY_PROVIDER_INVALID_RESPONSE');
        }
        return parsed.data.companies.map(({ symbol, name, sector, aliases }) => ({
            ticker: symbol, name, sector, verifiedAliases: aliases, source: 'TICKERNG_FIXTURE'
        }));
    };
}

// Choose the lookup source once when the application starts.
export function createTickerngProvider(): CompanyProvider {
    const environments = ['development', 'test'];
    if (process.env.TICKERNG_FIXTURES === 'true' && environments.includes(process.env.NODE_ENV ?? '')) {
        return createTickerngFixtureProvider();
    }
    const key = process.env.TICKERNG_API_KEY?.trim();
    if (!key || process.env.TICKERNG_ALLOW_METADATA_STORAGE !== 'true') {
        return async () => throwAppError('Live TickerNG lookup is unavailable', 'COMPANY_PROVIDER_UNAVAILABLE');
    }
    return createLiveTickerngProvider(key);
}

// Filing retention requires approval separately from issuer metadata.
export function createTickerngFilingsLookup(
    key = process.env.TICKERNG_API_KEY?.trim(),
    allowStorage = process.env.TICKERNG_ALLOW_FILING_METADATA_STORAGE === 'true',
    fetchApi: typeof fetch = fetch
): (ticker: string) => Promise<unknown> {
    if (!key || !allowStorage) {
        return async () => throwAppError('TickerNG filing discovery is unavailable', 'SOURCE_PROVIDER_UNAVAILABLE');
    }
    const { request, readBody } = createTickerngTransport(key, fetchApi, 'SOURCE');
    return async (ticker) => {
        const url = 'https://www.tickerng.com/api/v1/companies/' + encodeURIComponent(ticker) + '/filings';
        const signal = AbortSignal.timeout(15_000);
        return readBody(await request(url, signal), signal);
    };
}

const financialResponseByteLimit = 16 * 1024 * 1024;

/** Read the requested TickerNG financial statements within a decoded response-size limit. */
export function createTickerngFinancialsLookup(
    key = process.env.TICKERNG_API_KEY?.trim(),
    allowStorage = process.env.TICKERNG_ALLOW_FINANCIAL_DATA_STORAGE === 'true',
    fetchApi: typeof fetch = fetch
): (ticker: string, query: FinancialProviderQuery) => Promise<unknown> {
    const fetchFinancials = createFinancialsRequest(allowStorage ? key : undefined, fetchApi);
    return (ticker, query) => fetchFinancials(ticker, query, (body) => readBoundedJson(body, financialResponseByteLimit));
}

/** Read one complete historical response for inspection or separately authorized raw retention. */
export function createTickerngFinancialHistoryLookup(key = process.env.TICKERNG_API_KEY?.trim(), fetchApi: typeof fetch = fetch) {
    const fetchFinancials = createFinancialsRequest(key, fetchApi);
    return async (ticker: string, scope: FinancialProviderQuery['scope']) => {
        const bytes = await fetchFinancials(ticker, { statement: 'all', scope, includeUnverified: true }, async (response) => {
            // The financials endpoint has no documented paging contract. Reject partial or linked responses.
            if (response.status !== 200 || response.headers.has('content-range') || response.headers.has('link')) {
                await response.body?.cancel();
                throw new Error('TickerNG did not return a complete historical response');
            }
            return readBoundedBytes(response, financialResponseByteLimit);
        });
        return { ...readTickerngFinancialHistory(bytes, ticker, scope), bytes };
    };
}

/** Share the financials URL, query parameters, and deadline across provider readers. */
function createFinancialsRequest(key: string | undefined, fetchApi: typeof fetch) {
    const transport = key ? createTickerngTransport(key, fetchApi, 'FINANCIAL') : null;
    return async <T>(ticker: string, query: FinancialProviderQuery, read: (body: Response) => Promise<T>) => {
        if (!transport) {
            return throwAppError('TickerNG financial data is unavailable', 'FINANCIAL_PROVIDER_UNAVAILABLE');
        }
        const url = new URL('https://www.tickerng.com/api/v1/companies/' + encodeURIComponent(ticker) + '/financials');
        url.searchParams.set('statement', query.statement);
        url.searchParams.set('scope', query.scope);
        url.searchParams.set('includeUnverified', String(query.includeUnverified));
        if (query.period) url.searchParams.set('period', query.period);
        const signal = AbortSignal.timeout(15_000);
        const { request, readBody } = transport;
        return readBody(await request(url, signal), signal, read);
    };
}
