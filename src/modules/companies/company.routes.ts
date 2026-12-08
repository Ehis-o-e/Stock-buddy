import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rate-limit.middleware';
import { validateParams, validateQuery } from '../../shared/middleware/validation.middleware';
import { createCompanyController } from './company.controller';
import { stocksQuery, tickerParams } from './company.schema';
import type { CompanyCatalogue } from './company.service';

export function createCompanyRouter(catalogue: CompanyCatalogue): Router {
    const router = Router();
    const controller = createCompanyController(catalogue);
    router.use(createRateLimiter(60_000, 120));
    router.get('/', validateQuery(stocksQuery, 'Invalid catalogue query'), controller.listStocks);
    router.get('/:ticker', validateParams(tickerParams, 'Invalid ticker'), controller.showStock);
    return router;
}
