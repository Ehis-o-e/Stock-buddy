import { rateLimit } from 'express-rate-limit';
import { sendError } from '../utils/response.utils';

export const createRateLimiter = (windowMs: number, limit: number) =>
    rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        handler: (_req, res) => {
            sendError(res, 'Too many requests. Please try again later.', 'RATE_LIMIT_ERROR', 429);
        }
    });
