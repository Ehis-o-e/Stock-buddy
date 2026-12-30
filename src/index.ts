import 'dotenv/config';
import { appLogger } from '@app-core/logger';
import { createApp } from './app';
import { checkDatabase, disconnectDatabase } from './config/database';

// Check database availability before reporting that the HTTP server is listening.
async function start() {
    const port = Number(process.env.PORT ?? 5050);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('PORT must be an integer between 1 and 65535');
    }
    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required');
    }
    const app = createApp();
    try {
        await checkDatabase();
        appLogger.info('Database connected', 'DATABASE');
    } catch {
        appLogger.error('Database unavailable at startup', 'DATABASE');
    }
    const server = app.listen(port, '0.0.0.0');
    server.once('listening', () => appLogger.info({ port }, 'SERVER'));
    server.once('error', (error: NodeJS.ErrnoException) => {
        appLogger.error({ value: 'HTTP server failed', port, code: error.code ?? error.name }, 'SERVER');
        void disconnectDatabase().finally(() => process.exit(1));
    });

    const shutdown = () => {
        const deadline = setTimeout(() => process.exit(1), 10_000);
        deadline.unref();
        server.close((error) => {
            void disconnectDatabase().then(
                () => { clearTimeout(deadline); process.exitCode = error ? 1 : 0; },
                () => process.exit(1)
            );
        });
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
}

void start().catch((error: unknown) => {
    appLogger.error({ error: error instanceof Error ? error.name : 'UnknownError' }, 'SERVER');
    process.exitCode = 1;
});
