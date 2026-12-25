import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { isAppError } from '@app-core/errors';
import { disconnectDatabase } from '../src/config/database';
import { registerReviewedAnnualIncome } from '../src/modules/financials/annual-income-review';

/** Import an operator-reviewed annual income file into the database selected by DATABASE_URL. */
async function main() {
    const [path, ...extra] = process.argv.slice(2);
    if (!path || extra.length) {
        throw new Error('Usage: pnpm financials:review-annual-income <review.json>');
    }
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
    const input: unknown = JSON.parse(await readFile(path, 'utf8'));
    const result = await registerReviewedAnnualIncome(input, true);
    console.log(JSON.stringify(result, null, 2));
}

void (async () => {
    try {
        await main();
    } catch (error) {
        process.exitCode = 1;
        if (isAppError(error)) console.error(JSON.stringify({ code: error.errorCode, message: error.message, details: error.details }));
        else console.error(error instanceof Error ? error.message : 'Annual income review failed');
    } finally {
        await disconnectDatabase();
    }
})();
