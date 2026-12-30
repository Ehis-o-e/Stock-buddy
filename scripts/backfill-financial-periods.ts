import 'dotenv/config';
import { disconnectDatabase } from '../src/config/database';
import { tickerSchema } from '../src/modules/companies/company.schema';
import { backfillFinancialPeriods } from '../src/modules/financials/financial.service';

/** Preview one issuer's existing observations. Only an explicit --apply flag allows writes. */
async function main() {
    const [ticker, ...flags] = process.argv.slice(2);
    const apply = flags.includes('--apply');
    const year = flags.find((flag) => /^--provider-year=[1-9]\d{3}$/.test(flag));
    if (!ticker || flags.length !== Number(apply) + Number(!!year)) {
        throw new Error('Usage: ts-node scripts/backfill-financial-periods.ts <ticker> [--provider-year=YYYY] [--apply]');
    }
    const result = await backfillFinancialPeriods(tickerSchema.parse(ticker), {
        apply, year: year ? Number(year.split('=')[1]) : undefined
    });
    console.log(JSON.stringify(result, null, 2));
}

void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Financial period backfill failed');
    process.exitCode = 1;
}).finally(disconnectDatabase);
