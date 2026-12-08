import { Router } from 'express';
import { throwAppError } from '@app-core/errors';
import { getRateLimitConfig } from '../../config/rate-limit';
import { createAuthController } from './auth.controller';
import { requireAuth } from './auth.middleware';
import { createRateLimiter } from '../../shared/middleware/rate-limit.middleware';
import { validateBody } from '../../shared/middleware/validation.middleware';
import type { AuthService } from './auth.service';
import { loginSchema, signupSchema } from './auth.schema';

export function createAuthRouter(auth: AuthService, origin: string, secureCookies: boolean): Router {
    const router = Router();
    const controller = createAuthController(auth, secureCookies);
    const { windowMs } = getRateLimitConfig();
    const credentialsLimiter = createRateLimiter(windowMs, 20);

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        const requestOrigin = req.get('Origin');
        if (req.method === 'POST' && requestOrigin !== undefined && requestOrigin !== origin) {
            return throwAppError('Origin is forbidden', 'FORBIDDEN');
        }
        next();
    });
    router.post('/signup', credentialsLimiter, validateBody(signupSchema, 'Invalid signup payload'), controller.signup);
    router.post('/login', credentialsLimiter, validateBody(loginSchema, 'Invalid login payload'), controller.login);
    router.post('/refresh', createRateLimiter(windowMs, 120), controller.refresh);
    router.post('/logout', controller.logout);
    router.get('/me', requireAuth(auth), controller.me);
    return router;
}
