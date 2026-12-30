import { Response } from 'express';
import { ApiResponse } from '../types';
import { MESSAGES } from '@app-core/messages';

/** Keep the required credit on provider metadata that was saved before its import was retired. */
export function withStoredProviderAttribution<T extends object>(record: T, provider: string | null) {
    return provider === 'INVESTO' ? { ...record, dataAttribution: 'Data: Investo — investo.ng' } : record;
}

export const sendSuccess = <T>(
    res: Response,
    data: T,
    message: string = MESSAGES.COMMON.SUCCESS,
    statusCode: number = 200
): Response => {
    const response: ApiResponse<T> = {
        success: true,
        data,
        message
    };
    return res.status(statusCode).json(response);
};

export const sendError = (
    res: Response,
    message: string,
    code: string = 'ERROR',
    statusCode: number = 500,
    details?: unknown
): Response => {
    const response: ApiResponse = {
        success: false,
        error: {
            code,
            message,
            details
        }
    };
    return res.status(statusCode).json(response);
};
