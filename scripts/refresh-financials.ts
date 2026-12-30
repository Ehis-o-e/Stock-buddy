import 'dotenv/config';
import { disconnectDatabase } from '../src/config/database';
import { createTickerngFilingsLookup, createTickerngFinancialsLookup } from '../src/integrations/tickerng/tickerng.client';
import { tickerSchema } from '../src/modules/companies/company.schema';
import { financialQuery } from '../src/modules/financials/financial.schema';
import { createFinancialService } from '../src/modules/financials/financial.service';
import { createSourceService } from '../src/modules/sources/source.service';

/** Refresh one stored issuer and scope through the same importer used by the API. */
async function main() {
    const [ticker, flag, ...extra] = process.argv.slice(2);
    if (!ticker || extra.length || (flag && flag !== '--scope=company' && flag !== '--scope=group')) {
        throw new Error('Usage: ts-node scripts/refresh-financials.ts <ticker> [--scope=company|group]');
    }
    const query = financialQuery.parse({ scope: flag?.split('=')[1], limit: '1' });
    const financials = createFinancialService({
        sourceService: createSourceService(createTickerngFilingsLookup()),
        lookup: createTickerngFinancialsLookup()
    });
    const result = await financials.refresh(tickerSchema.parse(ticker), query);
    console.log(JSON.stringify({ import: result.import, history: 'history' in result ? result.history : undefined }, null, 2));
}

void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Financial refresh failed');
    process.exitCode = 1;
}).finally(disconnectDatabase);
