import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rate-limit.middleware';
import { validateParams, validateQuery } from '../../shared/middleware/validation.middleware';
import { tickerParams } from '../companies/company.schema';
import { createSourceController } from './source.controller';
import { documentParams, documentQuery } from './source.schema';
import type { createSourceService } from './source.service';

// Register the two public metadata routes with the existing validation and rate limiter.
export function createSourceRouter(service: ReturnType<typeof createSourceService>): Router {
    const router = Router();
    const controller = createSourceController(service);
    const limit = createRateLimiter(60_000, 120);
    router.get('/stocks/:ticker/documents', limit, validateParams(tickerParams, 'Invalid ticker'),
        validateQuery(documentQuery, 'Invalid documents query'), controller.list);
    router.get('/documents/:id', limit, validateParams(documentParams, 'Invalid document ID'), controller.get);
    return router;
}
