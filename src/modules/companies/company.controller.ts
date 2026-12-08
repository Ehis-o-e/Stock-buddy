import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.utils';
import type { StockQuery, TickerParams } from './company.schema';
import type { CompanyCatalogue } from './company.service';

// Convert validated HTTP inputs and catalogue results into the API response format.
export function createCompanyController(catalogue: CompanyCatalogue) {
    return {
        async listStocks(req: Request, res: Response) {
            const query = req.validatedQuery as StockQuery;
            return sendSuccess(res, await catalogue.search(query));
        },
        async showStock(req: Request, res: Response) {
            const { ticker } = req.validatedParams as TickerParams;
            return sendSuccess(res, await catalogue.getProfile(ticker));
        }
    };
}
