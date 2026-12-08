import type { RequestHandler } from 'express';
import type { OutgoingHttpHeader, OutgoingHttpHeaders } from 'node:http';
import { performance } from 'node:perf_hooks';

// Measure server processing time until the response headers are sent.
export const serverTiming: RequestHandler = (_req, res, next) => {
    const startedAt = performance.now();
    const writeHead = res.writeHead.bind(res);

    res.writeHead = (
        statusCode: number,
        statusMessageOrHeaders?: string | OutgoingHttpHeaders | OutgoingHttpHeader[],
        headers?: OutgoingHttpHeaders | OutgoingHttpHeader[]
    ) => {
        const duration = (performance.now() - startedAt).toFixed(2);
        res.setHeader('Server-Timing', `app;dur=${duration}`);
        if (typeof statusMessageOrHeaders === 'string') {
            return writeHead(statusCode, statusMessageOrHeaders, headers);
        }
        return writeHead(statusCode, statusMessageOrHeaders);
    };

    next();
};
