import type { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response.utils';
import type { TickerParams } from '../companies/company.schema';
import type { AnalysisOptions } from './analysis.schema';
import type { AnalysisService } from './analysis.service';

/** Bind validated analysis requests to the service. Express receives request-wide lookup and storage errors. */
export function createAnalysisController(service: AnalysisService) {
    return {
        /** Return completed evaluations, including partial data, in the API success envelope. */
        async get(req: Request, res: Response) {
            const { ticker } = req.validatedParams as TickerParams;
            const options = req.validatedQuery as AnalysisOptions;
            return sendSuccess(res, await service.analyseHistoricalProfitability(ticker, options));
        }
    };
}
