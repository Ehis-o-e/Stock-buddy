import type { RequestHandler } from 'express';
import { throwAppError } from '@app-core/errors';
import { MESSAGES } from '@app-core/messages';
import type { AuthService } from './auth.service';

export const requireAuth = (auth: AuthService): RequestHandler => async (req, _res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];
    if (!token) {
        return throwAppError(MESSAGES.AUTH.INVALID_TOKEN, 'UNAUTHORIZED');
    }
    req.user = await auth.authenticate(token);
    next();
};
