import dotenv from 'dotenv';
import { parseArgs } from 'node:util';
import { isAppError, throwAppError } from '@app-core/errors';
import { z } from 'zod';
import { mappingStatuses } from '../src/modules/financial-normalization/financial-label-matching';
import { scopeQuery } from '../src/modules/financial-normalization/financial-metric.schema';
import { mapHistoricalFinancialCapture } from '../src/modules/financials/historical-financial-mapping';

const reviewArgs = z.object({ captureId: z.uuid(), status: z.enum(mappingStatuses).optional() });

/** Accept an immutable capture ID and an optional outcome filter. */
function readOptions() {
    const usage = 'Usage: ts-node scripts/map-financial-history.ts <capture-id> [--status=matched|ambiguous|unmatched|out_of_scope]';
    try {
        const { values, positionals } = parseArgs({ allowPositionals: true, options: { status: { type: 'string' } } });
        if (positionals.length === 1) {
            const parsed = reviewArgs.safeParse({ captureId: positionals[0], status: values.status });
            if (parsed.success) return parsed.data;
        }
    } catch {
        // Argument parser errors can contain arbitrary input. Print the fixed usage string.
    }
    console.error(usage);
    process.exitCode = 1;
    return undefined;
}

/** Review an authorized local capture without importing metrics or sending a provider request. */
async function main() {
    const options = readOptions();
    if (!options) return;
    // Keep stdout valid JSON even when the shared database module loads .env again.
    process.env.DOTENV_CONFIG_QUIET = 'true';
    dotenv.config({ quiet: true });
    if (!process.env.TICKERNG_RAW_FINANCIAL_RETENTION_REF?.trim()) {
        throwAppError('A TickerNG raw retention agreement reference is required', 'FORBIDDEN');
    }
    process.env.DEBUG = '';
    const { createPrismaClient } = await import('@app-core/db');
    const db = createPrismaClient([]);
    try {
        const capture = await db.tickerngFinancialCapture.findUnique({
            where: { id: options.captureId },
            select: { id: true, scope: true, payload: true,
                company: { select: { ticker: true, sector: { select: { name: true } } } } }
        });
        if (!capture) return throwAppError('Financial capture not found', 'NOT_FOUND');
        const { id, payload, company } = capture;
        const report = mapHistoricalFinancialCapture({ id, payload, scope: scopeQuery.parse(capture.scope) },
            { ticker: company.ticker, sector: company.sector.name });
        const { status } = options;
        const mappings = status ? report.mappings.filter((row) => row.status === status) : report.mappings;
        console.log(JSON.stringify({ ...report, mappings }));
    } finally {
        await db.$disconnect();
    }
}

void main().catch((error: unknown) => {
    console.error(isAppError(error) ? error.errorCode : 'FINANCIAL_HISTORY_MAPPING_FAILED');
    process.exitCode = 1;
});
