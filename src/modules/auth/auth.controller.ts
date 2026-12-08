import type { Request, Response } from 'express';
import { throwAppError } from '@app-core/errors';
import { MESSAGES } from '@app-core/messages';
import type { AuthService } from './auth.service';
import { sendSuccess } from '../../shared/utils/response.utils';
import type { Credentials } from './auth.schema';
import { getValidatedBody } from '../../shared/utils/controller.helpers';

const cookieName = 'refresh_token';
const readRefreshCookie = (req: Request) =>
    req.get('Cookie')?.match(/(?:^|;\s*)refresh_token=([\w.-]+)(?:;|$)/)?.[1];

export function createAuthController(auth: AuthService, secure: boolean) {
    const cookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/api/v1/auth' } as const;
    function respondWithTokens(
        res: Response,
        tokens: { refreshToken: string; accessToken: string; expiresAt: Date },
        status = 200,
        user?: { id: string; email: string; active: boolean }
    ) {
        res.cookie(cookieName, tokens.refreshToken, { ...cookieOptions, expires: tokens.expiresAt });
        return sendSuccess(res, { accessToken: tokens.accessToken, ...(user && { user }) }, MESSAGES.COMMON.SUCCESS, status);
    }

    return {
        async signup(req: Request, res: Response) {
            const { email, password } = getValidatedBody<Credentials>(req);
            const result = await auth.signup(email, password);
            return respondWithTokens(res, result, 201, result.user);
        },
        async login(req: Request, res: Response) {
            const { email, password } = getValidatedBody<Credentials>(req);
            const result = await auth.login(email, password);
            return respondWithTokens(res, result, 200, result.user);
        },
        async refresh(req: Request, res: Response) {
            const token = readRefreshCookie(req);
            if (!token) {
                return throwAppError(MESSAGES.AUTH.INVALID_TOKEN, 'UNAUTHORIZED');
            }
            return respondWithTokens(res, await auth.refresh(token));
        },
        async logout(req: Request, res: Response) {
            const token = readRefreshCookie(req);
            if (token) {
                await auth.logout(token);
            }
            res.clearCookie(cookieName, cookieOptions).status(204).end();
        },
        me(req: Request, res: Response) {
            return sendSuccess(res, req.user);
        }
    };
}
