import type { Request, Response } from 'express';
import type { TickerParams } from '../companies/company.schema';
import { sendSuccess } from '../../shared/utils/response.utils';
import type { FinancialQuery } from './financial.schema';
import type { createFinancialService } from './financial.service';

// Adapt validated financial requests to the service boundary.
export function createFinancialController(service: ReturnType<typeof createFinancialService>) {
    return {
        // Return normalized financial metrics without provider payloads or credentials.
        async list(req: Request, res: Response) {
            const { ticker } = req.validatedParams as TickerParams;
            const query = req.validatedQuery as FinancialQuery;
            return sendSuccess(res, await service.get(ticker, query));
        }
    };
}
