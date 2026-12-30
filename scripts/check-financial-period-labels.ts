import 'dotenv/config';
import { isAppError } from '@app-core/errors';
import { z } from 'zod';
import { createTickerngFinancialsLookup } from '../src/integrations/tickerng/tickerng.client';
import { parsePeriodLabel } from '../src/modules/financials/financial-period-label';
import { tickerngFinancialResponse } from '../src/integrations/tickerng/tickerng-financials.schema';

const tickers = ['ZENITHBANK', 'MTNN', 'GTCO'];
const labelRow = z.object({ statement: z.enum(['income', 'cashflow', 'balance']).nullish(), period: z.string().max(500).nullish() });

/** Count label evidence in one consolidated response. The output contains only aggregate counts. */
async function check(ticker: string, lookup: ReturnType<typeof createTickerngFinancialsLookup>) {
    const response = await lookup(ticker, { statement: 'all', scope: 'group', includeUnverified: false });
    const batch = tickerngFinancialResponse.safeParse(response);
    if (!batch.success || batch.data.symbol !== ticker) throw new Error('Unexpected financial response for ' + ticker);

    const statements: Record<string, Record<string, number>> = {};
    for (const row of batch.data.rows) {
        const parsed = labelRow.safeParse(row);
        const statement = parsed.data?.statement ?? 'unknown';
        const period = parsePeriodLabel(parsed.data?.period ?? '');
        const evidence = period.precision + (period.months === null ? '' : '_WITH_DURATION');
        const counts = statements[statement] ??= {};
        counts[evidence] = (counts[evidence] ?? 0) + 1;
    }
    return { ticker, rows: batch.data.rows.length, statements };
}

/** Use the configured financials client without importing rows into PostgreSQL. */
async function main() {
    const lookup = createTickerngFinancialsLookup();
    const results = await Promise.allSettled(tickers.map((ticker) => check(ticker, lookup)));
    console.log(JSON.stringify(results.map((result, index) => {
        if (result.status === 'fulfilled') return result.value;
        process.exitCode = 1;
        return { ticker: tickers[index], error: isAppError(result.reason) ? result.reason.errorCode : 'UNEXPECTED_RESPONSE' };
    }), null, 2));
}

void main();
