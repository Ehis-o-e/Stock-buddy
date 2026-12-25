import express, { type ErrorRequestHandler, type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { appLogger } from '@app-core/logger';
import { getAuthConfig } from './modules/auth/auth.config';
import { checkDatabase } from './config/database';
import { getRateLimitConfig } from './config/rate-limit';
import * as analysisSnapshots from './modules/analysis/analysis.repository';
import { createAnalysisRouter } from './modules/analysis/analysis.routes';
import { createAnalysisService } from './modules/analysis/analysis.service';
import { createAuthRouter } from './modules/auth/auth.route';
import { createAuthService } from './modules/auth/auth.service';
import { createTickerngFilingsLookup, createTickerngFinancialsLookup, createTickerngProvider } from './integrations/tickerng/tickerng.client';
import { createCompanyRouter } from './modules/companies/company.routes';
import { createCompanyCatalogue } from './modules/companies/company.service';
import { createFinancialRouter } from './modules/financials/financial.routes';
import { createFinancialService } from './modules/financials/financial.service';
import { createSourceRouter } from './modules/sources/source.routes';
import { createSourceService } from './modules/sources/source.service';
import { sendError } from './shared/utils/response.utils';
import { sendNormalizedError } from './shared/utils/service-error.utils';
import { serverTiming } from './shared/middleware/server-timing.middleware';

export function createApp({
    enableAuth = process.env.AUTH_ENABLED === 'true',
    companyProvider = createTickerngProvider(),
    filingsLookup = createTickerngFilingsLookup(),
    financialsLookup = createTickerngFinancialsLookup()
} = {}): Express {
    const authConfig = enableAuth ? getAuthConfig() : undefined;
    const origin = authConfig?.origin ?? process.env.APP_ORIGIN ?? process.env.CORS_ORIGIN ?? false;
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', getRateLimitConfig().trustProxy);
    app.use(serverTiming);
    app.use((req, res, next) => {
        const requestId = randomUUID();
        res.set('X-Request-Id', requestId);
        res.on('finish', () => appLogger.info({
            requestId, method: req.method, status: res.statusCode
        }, 'HTTP'));
        next();
    });
    app.use(helmet());
    app.use(cors({ origin, credentials: Boolean(authConfig) }));
    app.use(express.json({ limit: '16kb' }));
    // Let deployment probes check the HTTP server without waking PostgreSQL.
    app.get('/live', (_req, res) => { res.sendStatus(200); });
    app.get('/health', async (_req, res) => {
        try {
            await checkDatabase();
            res.status(200).json({
                success: true,
                message: 'Server is healthy',
                timestamp: new Date().toISOString()
            });
        } catch {
            sendError(res, 'Database unavailable', 'SERVICE_UNAVAILABLE', 503);
        }
    });
    if (authConfig) {
        const authRouter = createAuthRouter(createAuthService(authConfig), authConfig.origin, authConfig.secureCookies);
        app.use('/api/v1/auth', authRouter);
    }
    const catalogue = createCompanyCatalogue(companyProvider);
    const sourceService = createSourceService(filingsLookup);
    const financials = createFinancialService({ sourceService, lookup: financialsLookup });
    app.use('/api/v1', createSourceRouter(sourceService));
    app.use('/api/v1', createFinancialRouter(financials));
    app.use('/api/v1', createAnalysisRouter(createAnalysisService({ catalogue, financials, snapshots: analysisSnapshots })));
    app.use('/api/v1/stocks', createCompanyRouter(catalogue));
    app.use((_req, res) => sendError(res, 'Route not found', 'NOT_FOUND', 404));
    const handleError: ErrorRequestHandler = (error, _req, res, next) => {
        if (res.headersSent) {
            return next(error);
        }
        const response = sendNormalizedError(res, error);
        if (response.statusCode >= 500) {
            appLogger.error({ requestId: res.get('X-Request-Id'), status: response.statusCode }, 'HTTP');
        }
    };
    app.use(handleError);
    return app;
}
