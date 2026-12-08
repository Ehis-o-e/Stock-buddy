import type { Request, Response } from 'express';
import type { TickerParams } from '../companies/company.schema';
import { sendSuccess } from '../../shared/utils/response.utils';
import type { DocumentQuery } from './source.schema';
import type { createSourceService } from './source.service';

// Adapt validated Express requests to the source service.
export function createSourceController(service: ReturnType<typeof createSourceService>) {
    return {
        // Return the filing page for an existing company.
        async list(req: Request, res: Response) {
            const { ticker } = req.validatedParams as TickerParams;
            return sendSuccess(res, await service.list(ticker, req.validatedQuery as DocumentQuery));
        },
        // Return one specific filing version.
        async get(req: Request, res: Response) {
            const { id } = req.validatedParams as { id: string };
            return sendSuccess(res, await service.get(id));
        }
    };
}
