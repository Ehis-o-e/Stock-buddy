import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isTicker, normalizeName, normalizeTicker } from './company-matching';

const searchText = z.string().trim().min(1).max(120).refine((value) => normalizeName(value).length > 0);
export const tickerSchema = z.string().trim().min(1).max(20).transform(normalizeTicker)
    .refine(isTicker, 'Invalid ticker');
const pageSize = z.string().min(1).max(2)
    .refine((value) => Array.from(value).every((digit) => digit >= '0' && digit <= '9'))
    .transform(Number).pipe(z.number().int().min(1).max(50));

const cursorSchema = z.object({
    query: z.string(), sector: z.string().optional(), rank: z.number().int().min(0).max(7),
    ticker: tickerSchema
});

// A cursor can only continue the search and sector that produced it.
function readCursor(cursor: string, query: string, sector?: string) {
    try {
        const decoded = Buffer.from(cursor, 'base64url');
        if (decoded.toString('base64url') !== cursor) return;
        const position = cursorSchema.safeParse(JSON.parse(decoded.toString('utf8')));
        if (position.success && position.data.query === query && position.data.sector === sector) {
            return { rank: position.data.rank, ticker: position.data.ticker };
        }
    } catch {
        return;
    }
    return undefined;
}

export const stocksQuery = z.object({
    query: searchText.optional(),
    sector: searchText.transform(normalizeName).optional(),
    limit: pageSize.optional().transform((value) => value ?? 20),
    cursor: z.string().min(1).max(800).optional()
}).transform(({ query, sector, limit, cursor }, context) => {
    const normalizedQuery = normalizeName(query ?? '');
    const normalizedTicker = normalizeTicker(query ?? '');
    const cursorKey = createHash('sha256').update(JSON.stringify([normalizedQuery, normalizedTicker])).digest('hex');
    const after = cursor ? readCursor(cursor, cursorKey, sector) : undefined;
    if (cursor && !after) {
        context.addIssue({ code: 'custom', path: ['cursor'], message: 'Invalid catalogue cursor' });
        return z.NEVER;
    }
    return { query, sector, limit, normalizedQuery, normalizedTicker, cursorKey, after };
});

export const tickerParams = z.object({ ticker: tickerSchema });
export type StockQuery = z.infer<typeof stocksQuery>;
export type TickerParams = z.infer<typeof tickerParams>;
