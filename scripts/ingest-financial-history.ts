import 'dotenv/config';
import { parseArgs } from 'node:util';
import { isAppError } from '@app-core/errors';
import { tickerSchema } from '../src/modules/companies/company.schema';
import { createHistoricalFinancialIngestion } from '../src/modules/financials/historical-financial-ingestion';

/** Accept a ticker and a single scope. Durable writes and rechecks must be explicit. */
function readOptions() {
    const usage = 'Usage: ts-node scripts/ingest-financial-history.ts <ticker> [--scope=group|company] [--store [--refresh]]';
    try {
        const { values, positionals } = parseArgs({ allowPositionals: true, options: {
            scope: { type: 'string', default: 'group' }, store: { type: 'boolean' }, refresh: { type: 'boolean' }
        } });
        const ticker = positionals.length === 1 ? tickerSchema.safeParse(positionals[0]) : undefined;
        const { scope, store, refresh } = values;
        if (ticker?.success && (scope === 'group' || scope === 'company') && (!refresh || store)) {
            return { ticker: ticker.data, scope, store, refresh } as const;
        }
    } catch {
        // CLI parser errors can include arbitrary argument text. Print only the usage string.
    }
    console.error(usage);
    process.exitCode = 1;
    return undefined;
}

/** Print counts and capture timestamps. Use a quiet database client for writes containing provider bytes. */
async function main() {
    const options = readOptions();
    if (!options) return;
    const { ticker, scope, store, refresh } = options;
    if (!store) {
        const capture = createHistoricalFinancialIngestion();
        console.log(JSON.stringify({ ticker, scope, ...await capture(ticker, { scope, mode: 'preview' }) }));
        return;
    }

    const retentionReference = process.env.TICKERNG_RAW_FINANCIAL_RETENTION_REF?.trim();
    if (!retentionReference) {
        console.error('FORBIDDEN: TICKERNG_RAW_FINANCIAL_RETENTION_REF must reference provider permission.');
        process.exitCode = 1;
        return;
    }
    // Prisma debug output can include query parameters even when query logging is disabled.
    process.env.DEBUG = '';
    const { createPrismaClient } = await import('@app-core/db');
    const db = createPrismaClient([]);
    try {
        const capture = createHistoricalFinancialIngestion({ store: { db, retentionReference } });
        console.log(JSON.stringify({ ticker, scope, ...await capture(ticker, { scope, mode: 'store', refresh }) }));
    } finally {
        await db.$disconnect();
    }
}

void main().catch((error: unknown) => {
    console.error(isAppError(error) ? error.errorCode : 'FINANCIAL_HISTORY_INGESTION_FAILED');
    process.exitCode = 1;
});
