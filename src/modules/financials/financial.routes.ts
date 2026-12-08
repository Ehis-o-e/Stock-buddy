import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rate-limit.middleware';
import { validateParams, validateQuery } from '../../shared/middleware/validation.middleware';
import { tickerParams } from '../companies/company.schema';
import { createFinancialController } from './financial.controller';
import { financialQuery } from './financial.schema';
import type { createFinancialService } from './financial.service';

// Register the bounded public financial metadata route.
export function createFinancialRouter(service: ReturnType<typeof createFinancialService>): Router {
    const router = Router();
    const controller = createFinancialController(service);
    router.get('/stocks/:ticker/financials', createRateLimiter(60_000, 120),
        validateParams(tickerParams, 'Invalid ticker'),
        validateQuery(financialQuery, 'Invalid financials query'), controller.list);
    return router;
}
