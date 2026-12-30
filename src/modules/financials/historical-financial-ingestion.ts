import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { throwAppError } from '@app-core/errors';
import { createTickerngFinancialHistoryLookup } from '../../integrations/tickerng/tickerng.client';
import { NGX } from '../companies/company.types';

type HistoryLookup = ReturnType<typeof createTickerngFinancialHistoryLookup>;
type Scope = Parameters<HistoryLookup>[1];
type CaptureOptions = { scope: Scope; mode: 'preview' | 'store'; refresh?: boolean };
type CaptureSummary = { rowCount: number; outcome: 'data' | 'no_data' } & (
    { mode: 'preview'; retrievedAt: Date } |
    { mode: 'stored' | 'cached'; captureId: string; firstRetrievedAt: Date; lastRetrievedAt: Date }
);
type CaptureStore = {
    db: Pick<PrismaClient, 'company' | 'tickerngFinancialCapture' | '$queryRaw'>;
    retentionReference: string;
};
const captureSummaryFields = { id: true, rowCount: true, firstRetrievedAt: true, lastRetrievedAt: true } as const;
type StoredCapture = { id: string; rowCount: number; firstRetrievedAt: Date; lastRetrievedAt: Date };

/** Capture TickerNG history independently of normalized financials. Store mode requires a provider agreement reference. */
export function createHistoricalFinancialIngestion({ lookup = createTickerngFinancialHistoryLookup(), store }:
    { lookup?: HistoryLookup; store?: CaptureStore } = {}) {
    const pending = new Map<string, Promise<CaptureSummary>>();

    /** Inspect one scope or reuse its last complete stored response. Refresh checks the provider before writing anything. */
    async function captureHistoricalFinancials(ticker: string, { scope, mode, refresh }: CaptureOptions): Promise<CaptureSummary> {
        if (mode === 'preview') {
            return once(`preview:${ticker}:${scope}`, async () => {
                const { rowCount } = await lookup(ticker, scope);
                return { mode: 'preview', rowCount, outcome: outcome(rowCount), retrievedAt: new Date() };
            });
        }
        if (!store?.retentionReference.trim()) {
            return throwAppError('A TickerNG raw retention agreement reference is required', 'FORBIDDEN');
        }
        const { db } = store;
        const company = await db.company.findUnique({ where: { exchange_ticker: { exchange: NGX, ticker } }, select: { id: true } });
        if (!company) return throwAppError('Company was not found', 'NOT_FOUND');

        const key = `store:${company.id}:${scope}`;
        if (!refresh) {
            const running = pending.get(key);
            if (running) return running;
            const latest = await db.tickerngFinancialCapture.findFirst({
                where: { companyId: company.id, scope },
                orderBy: [{ lastRetrievedAt: 'desc' }, { id: 'desc' }], select: captureSummaryFields
            });
            if (latest) return summarize(latest, 'cached');
        }
        return once(key, async () => {
            const capture = await lookup(ticker, scope);
            const stored = await saveCapture(db, company.id, scope, capture, new Date());
            return summarize(stored, 'stored');
        });
    }

    /** Share an in-flight provider check for the same issuer, scope, and storage mode. */
    function once(key: string, capture: () => Promise<CaptureSummary>) {
        let work = pending.get(key);
        if (!work) {
            work = capture().finally(() => pending.delete(key));
            pending.set(key, work);
        }
        return work;
    }

    return captureHistoricalFinancials;
}

/** Preserve the payload and both successful retrieval bounds when concurrent writers see the same response. */
async function saveCapture(db: CaptureStore['db'], companyId: string, scope: Scope,
    { bytes, rowCount, dataVersion, asOf }: Awaited<ReturnType<HistoryLookup>>, retrievedAt: Date) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    const [stored] = await db.$queryRaw<StoredCapture[]>`
        INSERT INTO "TickerngFinancialCapture" (
            "id", "companyId", "scope", "contentHash", "payload", "rowCount", "dataVersion", "asOf",
            "firstRetrievedAt", "lastRetrievedAt"
        ) VALUES (
            ${randomUUID()}::uuid, ${companyId}::uuid, ${scope}, ${hash}, ${bytes}, ${rowCount}, ${dataVersion}, ${asOf},
            ${retrievedAt}, ${retrievedAt}
        )
        ON CONFLICT ("companyId", "scope", "contentHash") DO UPDATE SET
            "firstRetrievedAt" = LEAST("TickerngFinancialCapture"."firstRetrievedAt", EXCLUDED."firstRetrievedAt"),
            "lastRetrievedAt" = GREATEST("TickerngFinancialCapture"."lastRetrievedAt", EXCLUDED."lastRetrievedAt")
        RETURNING "id", "rowCount", "firstRetrievedAt", "lastRetrievedAt"
    `;
    return stored;
}

/** Return safe capture metadata for the operator, with a complete zero-row response marked as no data. */
function summarize({ id, rowCount, firstRetrievedAt, lastRetrievedAt }: StoredCapture,
    mode: 'stored' | 'cached'): CaptureSummary {
    return { mode, outcome: outcome(rowCount), captureId: id, rowCount, firstRetrievedAt, lastRetrievedAt };
}

/** Keep a successful empty response distinct from an error. */
function outcome(rowCount: number) {
    return rowCount === 0 ? 'no_data' as const : 'data' as const;
}
