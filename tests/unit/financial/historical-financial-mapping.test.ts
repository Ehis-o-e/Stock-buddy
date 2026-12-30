import { describe, expect, it } from 'vitest';
import { mapHistoricalFinancialCapture } from '../../../src/modules/financials/historical-financial-mapping';

const source = { filingId: 'synthetic-filing', sourceUrl: 'https://example.com/report.pdf', page: 14 };

/** Build a complete synthetic Phase 2 envelope with source hints and an unresolved period label. */
function fixture(ticker: string, rows: Record<string, unknown>[]) {
    const items = rows.map((row) => ({ lineItem: 'unclassified', scope: 'group', period: 'col 1', checks: 'unchecked',
        statement: 'income', unit: "N'm", value: '12.0000', source, ...row }));
    const text = JSON.stringify({ symbol: ticker, scope: 'group', statement: 'all', available: Boolean(items.length),
        status: items.length ? 'ok' : 'no_fundamentals', totalItems: items.length, items });
    return { id: 'synthetic-capture', scope: 'group' as const, payload: Buffer.from(text) };
}

describe('Historical financial mapping', () => {
    it('maps DANGCEM labels and keeps unknown and mixed observations addressable', () => {
        const issuer = { ticker: 'DANGCEM', sector: 'Manufacturing' };
        const capture = fixture(issuer.ticker, [
            { lineItem: 'revenue', label: '  SALES-revenue ' },
            { label: 'Profit/(loss) for the year', unit: "N'000", checks: 'restated' },
            { label: 'Trade and other receivables', statement: 'balance' },
            { label: 'Unfamiliar line label' },
            { label: 'Cash generated from operations', statement: 'cashflow' }
        ]);
        const result = mapHistoricalFinancialCapture(capture, issuer);
        expect(result).toMatchObject({ captureId: capture.id, outcome: 'data', rowCount: 5, dictionaryVersion: 2, mappingVersion: 1,
            counts: { matched: 2, ambiguous: 1, unmatched: 1, out_of_scope: 1 } });
        expect(result.mappings).toMatchObject([
            { rowIndex: 0, status: 'matched', rule: 'DICTIONARY_ALIAS', metricCodes: ['REVENUE'],
                reported: { label: '  SALES-revenue ', period: 'col 1', unit: "N'm" },
                evidence: { statement: 'income', unitKind: 'CURRENCY', labels: [{ field: 'label', candidateCodes: ['REVENUE'] },
                    { field: 'lineItem', candidateCodes: ['REVENUE'] }] },
                source: { filingId: source.filingId, url: source.sourceUrl, page: source.page } },
            { rowIndex: 1, status: 'matched', metricCodes: ['NET_INCOME'], reported: { providerStatus: 'restated' } },
            { rowIndex: 2, status: 'ambiguous', rule: 'MIXED_TRADE_BALANCE', candidateCodes: ['TRADE_RECEIVABLES'] },
            { rowIndex: 3, status: 'unmatched', rule: 'NO_DICTIONARY_ALIAS' },
            { rowIndex: 4, status: 'out_of_scope', rule: 'CONCEPT_OUTSIDE_HISTORICAL_INPUTS',
                candidateCodes: ['CASH_GENERATED_FROM_OPERATIONS'] }
        ]);
        expect(capture.payload.toString()).toContain('"value":"12.0000"');
        expect(JSON.stringify(result)).not.toContain('12.0000');
    });

    it('maps the evidenced MTNN cash purchases in cash flow and preserves statement conflicts', () => {
        const issuer = { ticker: 'MTNN', sector: 'Telecommunications' };
        const result = mapHistoricalFinancialCapture(fixture(issuer.ticker, [
            { label: 'Acquisition of property and equipment', statement: 'cashflow' },
            { label: 'Purchase of intangible assets', statement: 'cashflow' },
            { label: 'Acquisition of property and equipment', statement: 'balance' },
            { label: 'Cash and cash equivalents', statement: 'balance', unit: 'shares' }
        ]), issuer);
        expect(result.mappings).toMatchObject([
            { status: 'matched', rule: 'HISTORICAL_DICTIONARY_ALIAS', metricCodes: ['PPE_PURCHASES'] },
            { status: 'matched', rule: 'DICTIONARY_ALIAS', metricCodes: ['INTANGIBLE_PURCHASES'] },
            { status: 'ambiguous', rule: 'STATEMENT_CONFLICT' },
            { status: 'ambiguous', rule: 'UNIT_CONFLICT' }
        ]);
    });

    it('flags operating working capital components that need a verified breakdown', () => {
        const issuer = { ticker: 'DANGCEM', sector: 'Manufacturing' };
        const result = mapHistoricalFinancialCapture(fixture(issuer.ticker, [
            { label: 'Prepayments', statement: 'balance' },
            { lineItem: 'customer_advances', statement: 'balance' },
            { label: 'Other current liabilities', statement: 'balance' }
        ]), issuer);
        expect(result.mappings).toMatchObject([
            { status: 'ambiguous', rule: 'OPERATING_BALANCE_BREAKDOWN_REQUIRED', candidateCodes: ['OTHER_OPERATING_CURRENT_ASSETS'] },
            { status: 'ambiguous', rule: 'OPERATING_BALANCE_BREAKDOWN_REQUIRED', candidateCodes: ['OTHER_OPERATING_CURRENT_LIABILITIES'] },
            { status: 'ambiguous', rule: 'OPERATING_BALANCE_BREAKDOWN_REQUIRED', candidateCodes: ['OTHER_OPERATING_CURRENT_LIABILITIES'] }
        ]);
    });

    it('uses explicitly established headings and neighboring rows for MTNN debt maturity', () => {
        const issuer = { ticker: 'MTNN', sector: 'Telecommunications' };
        const capture = fixture(issuer.ticker, [
            { label: 'Borrowings', statement: 'balance' },
            { label: 'Short-term loans', statement: 'balance' },
            { label: 'Lease liabilities', statement: 'balance' },
            { label: 'Current lease liabilities', statement: 'balance' },
            { label: 'Borrowings', statement: 'balance' },
            { label: 'Long-term loans', statement: 'balance', source: { ...source, page: 15 } }
        ]);
        const plain = mapHistoricalFinancialCapture(capture, issuer);
        expect(plain.mappings[0]).toMatchObject({ status: 'ambiguous', rule: 'DEBT_MATURITY_HEADING_REQUIRED' });

        const reviewed = mapHistoricalFinancialCapture(capture, issuer, [
            { heading: 'Current liabilities', rowIndices: [0, 1] },
            { heading: 'Non-current liabilities', rowIndices: [2, 3] },
            { heading: 'Non-current liabilities', rowIndices: [4, 5] }
        ]);
        expect(reviewed.mappings[0]).toMatchObject({ status: 'matched', rule: 'EXPLICIT_DEBT_SECTION',
            metricCodes: ['CURRENT_BORROWINGS'], evidence: { section: { heading: 'Current liabilities',
                neighbors: [{ rowIndex: 1, label: 'Short-term loans' }] } } });
        expect(reviewed.mappings[2]).toMatchObject({ status: 'ambiguous', rule: 'DEBT_SECTION_CONFLICT' });
        expect(reviewed.mappings[4]).toMatchObject({ status: 'ambiguous', rule: 'DEBT_MATURITY_HEADING_REQUIRED' });
    });

    it('keeps GTCO lender interest and shareholder attribution distinct', () => {
        const issuer = { ticker: 'GTCO', sector: 'Banking' };
        const result = mapHistoricalFinancialCapture(fixture(issuer.ticker, [
            { label: 'Interest expense' },
            { label: 'Interest and similar expenses' },
            { label: 'Profit attributable to owners of the parent' },
            { label: 'Profit for the year', source: { ...source, rowText: 'Profit attributable to ordinary shareholders' } }
        ]), issuer);
        expect(result.mappings).toMatchObject([
            { status: 'ambiguous', rule: 'LENDER_INCOME_CONTEXT_REQUIRED' },
            { status: 'out_of_scope', candidateCodes: ['BANK_INTEREST_EXPENSE'] },
            { status: 'matched', metricCodes: ['PROFIT_ATTRIBUTABLE_TO_OWNERS'] },
            { status: 'ambiguous', rule: 'CONFLICTING_LABELS', candidateCodes: ['NET_INCOME', 'PROFIT_ATTRIBUTABLE_TO_ORDINARY'] }
        ]);
    });

    it('resolves Zenith gross earnings with lender evidence and records explicitly combined EPS', () => {
        const issuer = { ticker: 'ZENITHBANK', sector: 'Banking' };
        const capture = fixture(issuer.ticker, [
            { lineItem: 'revenue', label: 'Gross earnings', unit: 'N?' },
            { lineItem: 'eps_basic', label: 'Basic and diluted (Naira)', unit: 'N/share' },
            { lineItem: 'eps_basic', label: 'Earnings per share', unit: 'N/share' },
            { lineItem: 'eps_basic', label: 'Basic EPS', unit: 'N?' },
            { lineItem: 'revenue', label: 'Revenue', statement: null }
        ]);
        const result = mapHistoricalFinancialCapture(capture, issuer);
        expect(result.mappings).toMatchObject([
            { status: 'out_of_scope', rule: 'BANK_GROSS_EARNINGS', candidateCodes: ['GROSS_EARNINGS'],
                evidence: { sector: 'Banking', unitKind: null } },
            { status: 'matched', rule: 'EXPLICIT_COMBINED_EPS', metricCodes: ['BASIC_EPS', 'DILUTED_EPS'] },
            { status: 'ambiguous', rule: 'EPS_BASIS_REQUIRED' },
            { status: 'ambiguous', rule: 'UNIT_REQUIRED' },
            { status: 'ambiguous', rule: 'STATEMENT_REQUIRED' }
        ]);
        expect(mapHistoricalFinancialCapture(capture, { ...issuer, sector: 'Financial Services' }).mappings[0])
            .toMatchObject({ status: 'ambiguous', rule: 'CONFLICTING_LABELS' });
    });

    it('reports SEPLAT’s confirmed empty response separately from mapping outcomes', () => {
        const issuer = { ticker: 'SEPLAT', sector: 'Oil and Gas' };
        expect(mapHistoricalFinancialCapture(fixture(issuer.ticker, []), issuer)).toMatchObject({
            outcome: 'no_data', rowCount: 0, counts: { matched: 0, ambiguous: 0, unmatched: 0, out_of_scope: 0 }, mappings: []
        });
    });
});
