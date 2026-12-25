import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rate-limit.middleware';
import { validateParams, validateQuery } from '../../shared/middleware/validation.middleware';
import { tickerParams } from '../companies/company.schema';
import { createAnalysisController } from './analysis.controller';
import { analysisQuery } from './analysis.schema';
import type { AnalysisService } from './analysis.service';

/**
 * Creates the router for `GET /api/v1/stocks/:ticker/analysis`.
 * Rate limits requests, normalizes the ticker, and validates the query before calling the controller.
 */
export function createAnalysisRouter(service: AnalysisService): Router {
    const router = Router();
    const controller = createAnalysisController(service);
    router.get('/stocks/:ticker/analysis', createRateLimiter(60_000, 120),
        validateParams(tickerParams, 'Invalid ticker'), validateQuery(analysisQuery, 'Invalid analysis query'), controller.get);
    return router;
}
