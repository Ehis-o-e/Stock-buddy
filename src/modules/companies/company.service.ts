import { isAppError, throwAppError } from '@app-core/errors';
import { importCompany } from './company-import.service';
import { resolveCandidates, resolveTicker } from './company-matching';
import { findByTicker, findCompanies } from './company.repository';
import type { StockQuery } from './company.schema';
import type { CompanyProvider, ProviderLookup } from './company.types';

// Use PostgreSQL for known companies and discover new issuers only when needed.
export function createCompanyCatalogue(provider: CompanyProvider) {
    const pending = new Map<string, Promise<void>>();

    function discover(input: ProviderLookup, sector?: string) {
        // Simultaneous requests for the same lookup share the provider call and import.
        const key = JSON.stringify([input.kind, input.value.toUpperCase(), sector]);
        const active = pending.get(key);
        if (active) {
            return active;
        }
        const lookup = (async () => {
            const candidates = await provider(input);
            // Exact ticker lookups require an exact match. Name searches can keep tied candidates.
            const matches = input.kind === 'ticker'
                ? resolveTicker(candidates, input.value)
                : resolveCandidates(candidates, input.value, sector);
            for (const company of matches) {
                // Import after the provider call has finished so database transactions stay short.
                await importCompany(company);
            }
        })().finally(() => pending.delete(key));
        pending.set(key, lookup);
        return lookup;
    }

    return {
        async search({
            query: value, normalizedQuery: query, normalizedTicker: ticker, cursorKey, sector, limit, after
        }: StockQuery) {
            const filters = { query, ticker, sector, limit, after };
            // Start with stored records. Fuzzy suggestions alone can still leave a company unresolved.
            let page = await findCompanies(filters);
            let lookupError: string | undefined;

            // Browse, pagination, and very short inputs stay local.
            if (value && query.length >= 3 && !after && (page.bestRank === undefined || page.bestRank === 7)) {
                try {
                    await discover({ kind: 'search', value }, sector);
                    // Read the saved rows again so new results also carry their permanent IDs.
                    page = await findCompanies(filters);
                } catch (error) {
                    if (!page.companies.length || !isAppError(error) || !error.errorCode.startsWith('COMPANY_PROVIDER_')) {
                        throw error;
                    }
                    lookupError = error.errorCode;
                }
            }
            const nextCursor = page.next
                ? Buffer.from(JSON.stringify({ query: cursorKey, sector,
                    rank: page.next.rank, ticker: page.next.ticker })).toString('base64url')
                : null;

            return { companies: page.companies, ambiguous: page.ambiguous, nextCursor,
                ...(lookupError && { lookupError }) };
        },

        async getProfile(ticker: string) {
            const existing = await findByTicker(ticker);
            if (existing) {
                return existing;
            }
            await discover({ kind: 'ticker', value: ticker });
            // Return the stored profile so callers see the same ID on later requests.
            const company = await findByTicker(ticker);
            return company ?? throwAppError('Company not found', 'NOT_FOUND');
        }
    };
}

export type CompanyCatalogue = ReturnType<typeof createCompanyCatalogue>;
