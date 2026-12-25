import { throwAppError } from '@app-core/errors';
import type { CompanyCandidate, CompanyProvider } from '../../modules/companies/company.types';
import { tickerngCompanyPage, tickerngCompanyProfile } from './tickerng.schema';

const companiesUrl = 'https://www.tickerng.com/api/v1/companies';
const pageSize = 50;
const maxPages = 4;

const invalidResponse = () =>
    throwAppError('TickerNG lookup returned invalid data', 'COMPANY_PROVIDER_INVALID_RESPONSE');

// Share bearer authentication, redirect restrictions, and sanitized errors across the API.
export function createTickerngTransport(
    apiKey: string, fetchApi: typeof fetch, scope: 'COMPANY' | 'SOURCE' | 'FINANCIAL'
) {
    const fail = (message: string, reason: string) => throwAppError(message, scope + '_PROVIDER_' + reason);
    async function request(url: string | URL, signal: AbortSignal) {
        try {
            const response = await fetchApi(url, {
                headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
                redirect: 'error', // Keep the bearer key on the official API host.
                signal
            });
            if (!response.ok) {
                await response.body?.cancel();
            }
            return response;
        } catch {
            if (signal.aborted) {
                return fail('TickerNG lookup timed out', 'TIMEOUT');
            }
            return fail('TickerNG lookup is unavailable', 'UNAVAILABLE');
        }
    }

    /** Read JSON with the caller's decoded byte limit when supplied. */
    async function readBody(response: Response, signal: AbortSignal, maxBytes?: number): Promise<unknown> {
        if (response.status === 429) {
            return fail('TickerNG lookup is rate limited', 'RATE_LIMITED');
        }
        if (!response.ok) {
            return fail('TickerNG lookup is unavailable', 'UNAVAILABLE');
        }
        try {
            return maxBytes === undefined ? await response.json() : await readBoundedJson(response, maxBytes);
        } catch {
            if (signal.aborted) {
                return fail('TickerNG lookup timed out', 'TIMEOUT');
            }
            return fail('TickerNG lookup returned invalid data', 'INVALID_RESPONSE');
        }
    }
    return { request, readBody };
}

/** Stop accumulating decoded bytes before an oversized response can reach JSON.parse. */
async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
    const reader = response.body?.getReader();
    if (!reader) throw new SyntaxError('Missing response body');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks: string[] = [];
    let total = 0;
    try {
        let chunk = await reader.read();
        while (!chunk.done) {
            total += chunk.value.byteLength;
            if (total > maxBytes) throw new RangeError('Response exceeds the byte limit');
            chunks.push(decoder.decode(chunk.value, { stream: true }));
            chunk = await reader.read();
        }
        chunks.push(decoder.decode());
        return JSON.parse(chunks.join(''));
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}

// Read issuer metadata from TickerNG's documented company endpoints.
export function createLiveTickerngProvider(apiKey: string, fetchApi: typeof fetch = fetch): CompanyProvider {
    const { request, readBody } = createTickerngTransport(apiKey, fetchApi, 'COMPANY');
    async function findCompany(ticker: string, signal: AbortSignal): Promise<CompanyCandidate[]> {
        const response = await request(companiesUrl + '/' + encodeURIComponent(ticker), signal);
        if (response.status === 404) {
            return [];
        }
        const parsed = tickerngCompanyProfile.safeParse(await readBody(response, signal));
        if (!parsed.success || parsed.data.symbol !== ticker) {
            return invalidResponse();
        }
        const { symbol, companyName, sector } = parsed.data;
        return [{ ticker: symbol, name: companyName, sector, verifiedAliases: [], source: 'TICKERNG' }];
    }

    async function searchCompanies(query: string, signal: AbortSignal): Promise<CompanyCandidate[]> {
        const url = new URL(companiesUrl);
        url.searchParams.set('q', query);
        const matches: CompanyCandidate[] = [];
        let offset = 0;

        // Bound provider calls and finish paging before resolving an ambiguous query.
        for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
            url.searchParams.set('limit', String(pageSize));
            url.searchParams.set('offset', String(offset));
            const response = await request(url, signal);
            const page = tickerngCompanyPage.safeParse(await readBody(response, signal));
            if (!page.success || page.data.offset !== offset || page.data.companies.length > page.data.limit) {
                return invalidResponse();
            }
            const { companies, limit, count } = page.data;
            for (const company of companies) {
                if (!company.companyName || !company.sector || company.listed === false) {
                    continue;
                }
                matches.push({
                    ticker: company.symbol,
                    name: company.companyName,
                    sector: company.sector,
                    verifiedAliases: company.aliases ?? [],
                    source: 'TICKERNG',
                    listingStatus: company.listed === true ? 'ACTIVE' : undefined
                });
            }
            offset += companies.length;
            // Some providers report page count rather than total count. A full page may still have a successor.
            if (companies.length < limit || (count > companies.length && offset >= count)) {
                return matches;
            }
        }

        return throwAppError('TickerNG search could not be completed', 'COMPANY_PROVIDER_UNAVAILABLE');
    }

    return (input) => {
        const signal = AbortSignal.timeout(5_000);
        return input.kind === 'ticker'
            ? findCompany(input.value, signal)
            : searchCompanies(input.value, signal);
    };
}
