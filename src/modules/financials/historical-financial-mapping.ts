import { readTickerngFinancialHistoryRows } from '../../integrations/tickerng/tickerng-financials.schema';
import { dictionaryVersion } from '../financial-normalization/financial-dictionary';
import { financialMappingVersion, financialRowObject, matchHistoricalLabel,
    type SectionEvidence } from '../financial-normalization/financial-label-matching';
import type { FinancialSelection } from '../financial-normalization/financial-metric.schema';

type CapturedHistory = { id: string; payload: Uint8Array; scope: FinancialSelection['scope'] };

/** A heading and original row positions whose order and membership were established by source evidence. */
type ObservedSection = { heading: string; rowIndices: readonly number[] };

/** Report one naming decision per archived item. The capture ID and zero-based index address its exact original amount. */
export function mapHistoricalFinancialCapture(capture: CapturedHistory, issuer: { ticker: string; sector: string | null },
    sections: readonly ObservedSection[] = []) {
    const { rows } = readTickerngFinancialHistoryRows(capture.payload, issuer.ticker, capture.scope);
    const observedSections = indexObservedSections(rows, sections);
    const counts = { matched: 0, ambiguous: 0, unmatched: 0, out_of_scope: 0 };
    const mappings = rows.map((row, rowIndex) => {
        const result = matchHistoricalLabel(row, issuer.sector, observedSections.get(rowIndex) ?? undefined);
        counts[result.status]++;
        return {
            rowIndex, ...result,
            reported: {
                label: stringField(row.label), lineItem: stringField(row.lineItem), period: stringField(row.period),
                statement: stringField(row.statement), scope: stringField(row.scope), unit: stringField(row.unit),
                providerStatus: stringField(row.checks)
            },
            source: sourceReference(row)
        };
    });
    return {
        captureId: capture.id, ticker: issuer.ticker, scope: capture.scope, sector: issuer.sector,
        dictionaryVersion, mappingVersion: financialMappingVersion, outcome: rows.length ? 'data' : 'no_data',
        rowCount: rows.length, counts, mappings
    };
}

/** Keep source page hints as supplied. The raw capture retains the full citation and row text. */
function sourceReference(row: Record<string, unknown>) {
    const source = financialRowObject(row.source);
    return {
        filingId: stringField(source?.filingId),
        url: stringField(source?.sourceUrl) ?? stringField(source?.url) ?? stringField(source?.href) ?? stringField(row.sourceUrl),
        page: typeof source?.page === 'number' && Number.isSafeInteger(source.page) && source.page > 0 ? source.page : null
    };
}

/** Give a section a location only when both its filing edition and original row context are available. */
function sectionLocation(row: Record<string, unknown>) {
    const { filingId, url, page } = sourceReference(row);
    return (filingId || url) && page !== null && typeof row.statement === 'string' &&
        typeof row.scope === 'string' && typeof row.period === 'string' && row.period.length
        ? JSON.stringify([filingId, url, page, row.statement, row.scope, row.period])
        : null;
}

/** Index only explicitly ordered rows from one verified filing location. Raw array adjacency supplies no heading evidence. */
function indexObservedSections(rows: Record<string, unknown>[], sections: readonly ObservedSection[]) {
    const contexts = new Map<number, SectionEvidence | null>();
    for (const { heading, rowIndices } of sections) {
        const first = rows[rowIndices[0]];
        const location = first ? sectionLocation(first) : null;
        if (!heading.trim() || !location || rowIndices.some((index) =>
            !Number.isInteger(index) || !rows[index] || sectionLocation(rows[index]) !== location)) continue;
        for (const [position, rowIndex] of rowIndices.entries()) {
            if (contexts.has(rowIndex)) {
                contexts.set(rowIndex, null);
                continue;
            }
            const neighbors: SectionEvidence['neighbors'] = [];
            for (const index of [rowIndices[position - 1], rowIndices[position + 1]]) {
                const label = stringField(rows[index]?.label);
                if (label) neighbors.push({ rowIndex: index, label });
            }
            contexts.set(rowIndex, { heading, neighbors });
        }
    }
    return contexts;
}

/** Preserve the text of a reported provider field. */
function stringField(value: unknown) {
    return typeof value === 'string' ? value : null;
}
