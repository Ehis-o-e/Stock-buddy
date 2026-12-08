import type { Request } from 'express';
import { throwAppError } from '@app-core/errors';
import { MESSAGES } from '@app-core/messages';

export const getValidatedBody = <T>(req: Request): T => {
    if (req.validatedBody === undefined || req.validatedBody === null) {
        throwAppError(MESSAGES.COMMON.REQUEST_FAILED, 'VALIDATION_ERROR');
    }
    return req.validatedBody as T;
};
