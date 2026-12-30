import { throwAppError } from '@app-core/errors';
import { z } from 'zod';
import { tickerSchema } from '../../modules/companies/company.schema';
import { periodType, scopeQuery, statementQuery, type FinancialSelection } from '../../modules/financial-normalization/financial-metric.schema';
import { parseJsonBytes } from '../../shared/utils/bounded-json';

const text = z.string().trim().min(1).max(500);
const reportedLabel = z.string().max(500).refine((label) => label.trim().length > 0);
const providerDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
    .transform((value) => new Date(value));
// Plain amounts allow scientific notation. Printed amounts use comma-separated groups of three digits.
const plainDecimal = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const groupedDecimal = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const decimalText = z.union([
    z.number().finite().refine((value) => !Number.isInteger(value) || Number.isSafeInteger(value)),
    z.string().trim().min(1).max(128).refine((value) => plainDecimal.test(value) || groupedDecimal.test(value))
]).transform((value) => String(value).split(',').join(''));
const missingAmount = z.string().trim().toLowerCase().pipe(z.enum(['', '-', '–', '—', 'n/a'])).transform(() => null);
const reportedAmount = z.union([decimalText, missingAmount]).nullish();

const sourceCitation = z.object({
    page: z.number().int().positive().max(2_147_483_647).nullish(),
    row: text.nullish(),
    rowText: text.nullish(),
    url: z.url().max(2048).nullish(),
    href: z.url().max(2048).nullish(),
    sourceUrl: z.url().max(2048).nullish()
});

/** Parse TickerNG line fields. A restatement label identifies a revision without confirming an arithmetic check. */
export const tickerngFinancialLine = z.object({
    symbol: tickerSchema,
    lineItem: reportedLabel,
    label: z.string().max(500).nullish(),
    value: reportedAmount,
    unit: text,
    naira: reportedAmount,
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).nullish(),
    checks: z.string().trim().min(1).max(64).nullish(),
    source: sourceCitation.nullish(),
    sourceUrl: z.url().max(2048).nullish(),
    statement: statementQuery.exclude(['all']).nullish(),
    scope: scopeQuery.nullish(),
    period: text.nullish(),
    periodType: periodType.exclude(['UNKNOWN']).nullish(),
    fiscalYear: z.number().int().min(1).max(9999).nullish(),
    periodStart: providerDate.nullish(),
    periodEnd: providerDate.nullish(),
    cumulative: z.boolean().nullish(),
    reportedAt: providerDate.nullish()
});

// The observed all-statements response for Dangote has 11,058 rows.
const providerRows = z.array(z.unknown()).max(20_000);

const tickerngFinancialEnvelope = z.object({
    symbol: tickerSchema,
    items: providerRows,
    scope: scopeQuery.nullish(),
    statement: statementQuery.nullish()
}).transform(({ symbol, items, scope, statement }) => ({ symbol, rows: items, scope: scope ?? null, statement: statement ?? null }));

/** Validate batch structure before individual rows are examined. An envelope supplies issuer and scope when present. */
export const tickerngFinancialResponse = z.union([
    tickerngFinancialEnvelope,
    providerRows.transform((rows) => ({ symbol: null, rows, scope: null, statement: null })),
    z.looseObject({ symbol: tickerSchema, lineItem: reportedLabel, items: z.never().optional() }).transform((row) =>
        ({ symbol: row.symbol, rows: [row] as unknown[], scope: null, statement: null }))
]);

export type TickerngFinancialLine = z.infer<typeof tickerngFinancialLine>;
export type TickerngFinancialBatch = z.infer<typeof tickerngFinancialResponse>;

/** Filter a provider statement request without exposing the API's pagination. */
export type FinancialProviderQuery = Pick<FinancialSelection, 'period' | 'statement' | 'scope'> & {
    includeUnverified: boolean;
};

/** Validate a TickerNG payload and reject an envelope for another ticker or reporting scope. */
export function readTickerngBatch(payload: unknown, ticker: string, scope: FinancialSelection['scope']) {
    const parsed = tickerngFinancialResponse.safeParse(payload);
    if (!parsed.success || !matchesBatchTicker(parsed.data, ticker) || (parsed.data.scope && parsed.data.scope !== scope)) {
        return throwAppError('TickerNG returned invalid financial data', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
    }
    return parsed.data;
}

/** Reject a batch whose envelope or explicit row symbols identify a different issuer. */
function matchesBatchTicker(batch: TickerngFinancialBatch, ticker: string) {
    if (batch.symbol !== null && batch.symbol !== ticker) return false;
    return batch.rows.every((item) => {
        const symbol = item && typeof item === 'object' && 'symbol' in item ? item.symbol : undefined;
        if (symbol === undefined) return true;
        const parsed = tickerSchema.safeParse(symbol);
        return !parsed.success || parsed.data === ticker;
    });
}

const rowCount = z.number().int().nonnegative();
const historyEnvelope = z.looseObject({
    symbol: tickerSchema,
    scope: scopeQuery,
    statement: z.literal('all'),
    status: z.enum(['ok', 'no_fundamentals']),
    available: z.boolean(),
    items: providerRows,
    totalItems: rowCount,
    checkedCount: rowCount.optional(),
    unverifiedCount: rowCount.optional(),
    dataVersion: z.string().max(128).nullish(),
    asOf: z.string().max(64).nullish()
});
const historyRowIdentity = z.object({
    lineItem: z.string().min(1), symbol: tickerSchema.nullish(), scope: scopeQuery.nullish()
});
const pagingFields = [
    'pagination', 'pageInfo', 'page', 'offset', 'limit', 'totalPages', 'cursor', 'nextCursor', 'continuationToken',
    'next', 'nextPage', 'nextOffset', 'previousPage', 'hasMore', 'hasNextPage', 'links', 'partial', 'truncated'
] as const;

/** Confirm the archived envelope is complete and keep the provider items in their original order. */
export function readTickerngFinancialHistoryRows(bytes: Uint8Array, ticker: string, scope: FinancialSelection['scope']) {
    let document: unknown;
    try {
        document = parseJsonBytes(bytes);
    } catch {
        return invalidFinancialHistory();
    }
    const parsed = historyEnvelope.safeParse(document);
    if (!parsed.success || parsed.data.symbol !== ticker || parsed.data.scope !== scope) {
        return invalidFinancialHistory();
    }

    const { items, totalItems, checkedCount, unverifiedCount, status, available, dataVersion, asOf } = parsed.data;
    if (items.length !== totalItems || pagingFields.some((field) => {
        const value = parsed.data[field];
        return value != null && value !== false;
    })) {
        return invalidFinancialHistory();
    }
    if (checkedCount !== undefined && unverifiedCount !== undefined && checkedCount + unverifiedCount !== totalItems) {
        return invalidFinancialHistory();
    }
    if (available !== (totalItems > 0) || (status === 'no_fundamentals') !== (totalItems === 0)) {
        return invalidFinancialHistory();
    }
    for (const item of items) {
        const row = historyRowIdentity.safeParse(item);
        if (!row.success || (row.data.symbol != null && row.data.symbol !== ticker) ||
            (row.data.scope != null && row.data.scope !== scope)) return invalidFinancialHistory();
    }
    // The identity check above establishes the row shape without replacing the original fields.
    return { rows: items as Record<string, unknown>[], rowCount: totalItems, dataVersion: dataVersion ?? null, asOf: asOf ?? null };
}

/** Report completeness to the capture workflow without forwarding the raw rows. */
export function readTickerngFinancialHistory(bytes: Uint8Array, ticker: string, scope: FinancialSelection['scope']) {
    const { rowCount, dataVersion, asOf } = readTickerngFinancialHistoryRows(bytes, ticker, scope);
    return { rowCount, dataVersion, asOf };
}

/** Keep parser messages and provider details out of operator output. */
function invalidFinancialHistory(): never {
    return throwAppError('TickerNG financial history is incomplete or invalid', 'FINANCIAL_PROVIDER_INVALID_RESPONSE');
}

