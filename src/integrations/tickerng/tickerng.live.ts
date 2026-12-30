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

    /** Report transport or body-reading failures without exposing the provider payload. */
    function readBody(response: Response, signal: AbortSignal): Promise<unknown>;
    function readBody<T>(response: Response, signal: AbortSignal, read: (response: Response) => Promise<T>): Promise<T>;
    async function readBody(response: Response, signal: AbortSignal,
        read: (response: Response) => Promise<unknown> = (body) => body.json()): Promise<unknown> {
        if (response.status === 429) {
            return fail('TickerNG lookup is rate limited', 'RATE_LIMITED');
        }
        if (!response.ok) {
            return fail('TickerNG lookup is unavailable', 'UNAVAILABLE');
        }
        try {
            return await read(response);
        } catch {
            if (signal.aborted) {
                return fail('TickerNG lookup timed out', 'TIMEOUT');
            }
            return fail('TickerNG lookup returned invalid data', 'INVALID_RESPONSE');
        }
    }
    return { request, readBody };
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
