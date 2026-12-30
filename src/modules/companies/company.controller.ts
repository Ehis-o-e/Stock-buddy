import type { Request, Response } from 'express';
import { sendSuccess, withStoredProviderAttribution } from '../../shared/utils/response.utils';
import type { StockQuery, TickerParams } from './company.schema';
import type { CompanyCatalogue } from './company.service';

// Convert validated HTTP inputs and catalogue results into the API response format.
export function createCompanyController(catalogue: CompanyCatalogue) {
    return {
        async listStocks(req: Request, res: Response) {
            const query = req.validatedQuery as StockQuery;
            const result = await catalogue.search(query);
            return sendSuccess(res, { ...result, companies: result.companies.map(companyResponse) });
        },
        async showStock(req: Request, res: Response) {
            const { ticker } = req.validatedParams as TickerParams;
            return sendSuccess(res, companyResponse(await catalogue.getProfile(ticker)));
        }
    };
}

/** Expose the evidence recorded at discovery alongside the company's formal listing status. */
function companyResponse<T extends { source: string | null; lastQuoteDate: Date | null }>(record: T) {
    const { lastQuoteDate, ...company } = record;
    if (company.source !== 'INVESTO') return company;
    const listingEvidence = { listedInInvestoDirectory: true, latestQuoteDate: lastQuoteDate?.toISOString().slice(0, 10) ?? null };
    return withStoredProviderAttribution({ ...company, listingEvidence }, company.source);
}
