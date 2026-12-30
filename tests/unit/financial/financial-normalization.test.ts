import { describe, expect, it } from 'vitest';
import { readTickerngBatch, tickerngFinancialResponse } from '../../../src/integrations/tickerng/tickerng-financials.schema';
import { indexAliases } from '../../../src/modules/financial-normalization/financial-dictionary';
import { normalizeFinancialBatch } from '../../../src/modules/financial-normalization/normalize-financial-batch';
import { financialQuery } from '../../../src/modules/financials/financial.schema';

const query = financialQuery.parse({ year: '2025' });

/** Process a fictional provider row with a reported fiscal period. */
function process(line: Record<string, unknown>) {
    const parsed = tickerngFinancialResponse.parse({
        symbol: 'MTNN', period: 'FY2025', periodType: 'FY', scope: 'group', ...line
    });
    return normalizeFinancialBatch(parsed, { companyId: 'company-id', selection: query });
}

describe('Financial normalization', () => {
    it('preserves distinct candidates when aliases normalize to the same spelling', () => {
        const index = indexAliases({
            REVENUE: { aliases: ['Shared Label', 'shared_label'] },
            NET_REVENUE: { aliases: ['SHARED-LABEL'] }
        });
        expect(index.get('shared_label')).toEqual(new Set(['REVENUE', 'NET_REVENUE']));
    });

    it('converts NGN millions to base naira without losing the reported amount', () => {
        const { drafts: [metric] } = process({
            lineItem: '  TuRNoVeR  ', value: '3,500', unit: 'NGN million', naira: '3500000000', checks: 'ok'
        });

        expect(metric).toMatchObject({
            metricCode: 'REVENUE', value: '3500000000', reportedValue: '3500',
            currency: 'NGN', unitKind: 'CURRENCY', reportedUnit: 'NGN million', periodType: 'FY', flowType: 'FLOW',
            reportedLabel: '  TuRNoVeR  ', dictionaryVersion: 2
        });
    });

    it('preserves negative values and high decimal precision', () => {
        const { drafts: [loss] } = process({
            lineItem: 'profit_after_tax', value: '-1250', unit: "N'000", checks: 'ok'
        });
        const { drafts: [cash] } = process({
            lineItem: 'net_cash_from_operating_activities', value: '0.123456789012345678', unit: 'NGN', checks: 'unverified'
        });

        expect(loss.value).toBe('-1250000');
        expect(cash.value).toBe('0.123456789012345678');
        expect(cash.verificationStatus).toBe('UNVERIFIED');
        expect(cash.providerCheckStatus).toBe('UNVERIFIED');
    });

    it('does not infer unsupported lines or missing values', () => {
        expect(process({ lineItem: 'earnings_per_share', value: '4', unit: 'NGN' }))
            .toMatchObject({ drafts: [], ignoredRows: 1, unknownLabelRows: 1 });
        expect(process({ lineItem: 'Turnvoer', value: '4', unit: 'NGN' }))
            .toMatchObject({ drafts: [], unknownLabelRows: 1 });
        expect(process({ lineItem: 'Terminal growth rate', value: '4', unit: '%', statement: 'balance' }))
            .toMatchObject({ drafts: [], unknownLabelRows: 1 });
        expect(process({ lineItem: 'revenue', unit: 'NGN' })).toMatchObject({ drafts: [],
            issues: [{ code: 'VALUE_MISSING', withheld: true }] });
        expect(process({ lineItem: 'revenue', unit: 'NGN', value: '—' })).toMatchObject({ drafts: [],
            issues: [{ code: 'VALUE_MISSING', withheld: true }] });
    });

    it('uses an exact printed label when the provider identifier has no alias', () => {
        expect(process({ lineItem: 'unspecified_revenue_line', label: 'Sales revenue', statement: 'income',
            value: '30', unit: 'NGN' }).drafts).toMatchObject([
            { metricCode: 'REVENUE', reportedLabel: 'Sales revenue', value: '30' }
        ]);
    });

    it('keeps historical mapping rules out of the existing importer', () => {
        expect(process({ lineItem: 'unclassified', label: 'Acquisition of property and equipment',
            statement: 'cashflow', unit: 'NGN', value: '12' })).toMatchObject({ drafts: [], unknownLabelRows: 1 });
        expect(process({ lineItem: 'revenue', label: 'Gross earnings', statement: 'income', unit: 'NGN', value: '12' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'LABEL_CONTEXT_MISMATCH', withheld: true }] });
    });

    it.each([
        'Ordinary shareholders\u2019 equity', 'Common shareholders\u2019 equity', 'Ordinary equity', 'Common equity',
        'Equity attributable to ordinary shareholders', 'Equity attributable to common shareholders',
        'Equity attributable to ordinary equity holders', 'Ordinary equity holders\u2019 equity'
    ])('recognizes %s as ordinary equity on a balance sheet', (label) => {
        expect(process({ lineItem: label, statement: 'balance', unit: 'NGN', value: '25' }).drafts).toMatchObject([
            { metricCode: 'ORDINARY_EQUITY', reportedLabel: label, flowType: 'STOCK', value: '25' }
        ]);
    });

    it.each([
        ['Total equity', 'TOTAL_EQUITY'], ['Equity attributable to owners of the parent', 'EQUITY_ATTRIBUTABLE_TO_OWNERS']
    ])('keeps %s under its reported definition', (label, metricCode) => {
        expect(process({ lineItem: label, statement: 'balance', unit: 'NGN', value: '25' }).drafts).toMatchObject([{ metricCode }]);
    });

    it.each([
        { label: 'Basic earnings per share', statement: 'income', unit: 'kobo per share', value: '250',
            code: 'BASIC_EPS', kind: 'CURRENCY_PER_SHARE', canonical: '2.5', currency: 'NGN' },
        { label: 'Number of ordinary shares outstanding', statement: 'balance', unit: 'million shares', value: '12',
            code: 'ORDINARY_SHARES_OUTSTANDING', kind: 'SHARES', canonical: '12000000', currency: null },
        { label: 'Capital adequacy ratio', statement: 'balance', unit: '%', value: '16',
            code: 'REGULATORY_CAPITAL_RATIO', kind: 'RATIO', canonical: '0.16', currency: null },
        { label: 'Non-performing loan ratio', statement: 'balance', unit: 'percent', value: '0',
            code: 'NON_PERFORMING_LOAN_RATIO', kind: 'RATIO', canonical: '0', currency: null },
        { label: 'Net interest income', statement: 'income', unit: 'NGN', value: '25',
            code: 'NET_INTEREST_INCOME', kind: 'CURRENCY', canonical: '25', currency: 'NGN' },
        { label: 'Non–current assets', statement: 'balance', unit: 'NGN', value: '25',
            code: 'NONCURRENT_ASSETS', kind: 'CURRENCY', canonical: '25', currency: 'NGN' }
    ])('normalizes $label using its declared unit and statement', ({ label, statement, unit, value, code, kind, canonical, currency }) => {
        expect(process({ lineItem: label, statement, unit, value }).drafts).toMatchObject([
            { metricCode: code, unitKind: kind, reportedValue: value, value: canonical, currency }
        ]);
    });

    it('leaves exact aliases unresolved when statement, unit or source evidence disagrees', () => {
        expect(process({ lineItem: 'Basic EPS', value: '250', unit: 'kobo per share' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'STATEMENT_UNCONFIRMED' }] });
        expect(process({ lineItem: 'Basic EPS', value: '250', unit: 'kobo per share', statement: 'balance' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'STATEMENT_MISMATCH' }] });
        expect(process({ lineItem: 'Basic EPS', value: '250', unit: 'kobo', statement: 'income' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'UNSUPPORTED_UNIT' }] });
        expect(process({ lineItem: 'Capital adequacy ratio', value: '16', unit: 'ratio', statement: 'balance' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'UNSUPPORTED_UNIT' }] });
        expect(process({ lineItem: 'Turnover', value: '250', unit: 'NGN million', currency: 'USD', statement: 'income' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'UNSUPPORTED_UNIT' }] });
        expect(process({ lineItem: 'Net income', value: '250', unit: 'NGN', statement: 'income',
            source: { row: 'Profit attributable to ordinary shareholders' } }))
            .toMatchObject({ drafts: [], issues: [{ code: 'LABEL_CONTEXT_MISMATCH' }] });
    });

    it('requires a confirmed sign for explicit losses and cash outflows', () => {
        expect(process({ lineItem: 'Gross loss', value: '12', unit: 'NGN', statement: 'income' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'SIGN_UNCONFIRMED' }] });
        expect(process({ lineItem: 'Net cash used in operating activities', value: '-12', unit: 'NGN', statement: 'cashflow' }))
            .toMatchObject({ drafts: [{ metricCode: 'OPERATING_CASH_FLOW', value: '-12' }] });
        expect(process({ lineItem: 'Gross profit or loss', value: '12', unit: 'NGN', statement: 'income' }))
            .toMatchObject({ drafts: [{ metricCode: 'GROSS_PROFIT', value: '12' }] });
    });

    it('rejects an unsupported unit instead of applying an assumed scale', () => {
        expect(process({ lineItem: 'total_assets', value: '10', unit: 'NGN bags', currency: 'NGN' }))
            .toMatchObject({ drafts: [], issues: [{ code: 'UNSUPPORTED_UNIT', withheld: true }] });
    });

    it('accepts TickerNG financial envelopes and its abbreviated units', () => {
        const parsed = tickerngFinancialResponse.parse({
            symbol: 'MTNN', status: 'ok', items: [{
                lineItem: 'total_assets', label: 'Total assets', value: 10, unit: "N'm", naira: 10000000,
                checks: 'unchecked', statement: 'balance', scope: 'group', period: '2025',
                source: { sourceUrl: 'https://example.com/report.pdf', page: 3, rowText: 'Total assets' }
            }]
        });
        const { drafts: [metric] } = normalizeFinancialBatch(parsed, { companyId: 'company-id', selection: query });

        expect(metric).toMatchObject({
            metricCode: 'TOTAL_ASSETS', value: '10000000', reportedValue: '10',
            providerCheckStatus: 'UNVERIFIED', sourcePageNumber: 3,
            providerSourceUrl: 'https://example.com/report.pdf', sourceRow: 'Total assets'
        });
    });

    it('accepts restated lines without treating them as verified or arithmetically checked', () => {
        const parsed = tickerngFinancialResponse.parse({
            symbol: 'GTCO', items: [
                { lineItem: 'operating_cash_flow', value: '123', unit: 'NGN', checks: 'restated',
                    statement: 'cashflow', scope: 'group', period: 'Dec-2025' },
                { lineItem: 'revenue', value: '456', unit: 'NGN', checks: 'ok',
                    statement: 'income', scope: 'group', period: 'Dec-2025' }
            ]
        });
        const { drafts: [restated, checked] } = normalizeFinancialBatch(parsed, { companyId: 'company-id', selection: query });
        expect(restated).toMatchObject({ metricCode: 'OPERATING_CASH_FLOW', verificationStatus: 'UNVERIFIED',
            providerCheckStatus: 'UNVERIFIED', consistencyStatus: 'NOT_CHECKED',
            consistencyNote: 'TickerNG marked this figure as restated' });
        expect(checked).toMatchObject({ metricCode: 'REVENUE', providerCheckStatus: 'OK', consistencyStatus: 'PASSED' });
    });

    it('isolates novel check labels and unknown units while keeping observed periods and conflicts', () => {
        const revenue = { lineItem: 'revenue', value: '20', unit: 'NGN', checks: 'ok', period: '2025',
            periodStart: '2025-01-01', periodEnd: '2025-12-31' };
        const parsed = tickerngFinancialResponse.parse({ symbol: 'GTCO', scope: 'group', items: [
            revenue, revenue, { ...revenue, value: '21', checks: 'restated' },
            { lineItem: 'total_assets', value: '80', unit: 'NGN', checks: 'reconciled', period: '2025' },
            { lineItem: 'total_liabilities', value: '10', unit: 'NGN bags', period: '2025' },
            { lineItem: 'net_income', value: '3', unit: 'NGN', period: '2024' },
            { lineItem: 'operating_cash_flow', value: '6', unit: 'NGN', period: '2025', fiscalPeriodEnd: '2025-12-31' }
        ] });
        const result = normalizeFinancialBatch(parsed, { companyId: 'company-id', selection: query });
        expect(result.drafts.map(({ value }) => value)).toEqual(['20', '21', '6']);
        expect(result.drafts[2].periodEnd).toBeNull();
        expect(result).toMatchObject({ duplicateRows: 1, ignoredRows: 1, issues: [
            { code: 'CONFLICTING_VALUES', withheld: false },
            { code: 'UNKNOWN_PROVIDER_CHECK', providerCheckLabel: 'reconciled', withheld: true },
            { code: 'UNSUPPORTED_UNIT', withheld: true },
            { code: 'PERIOD_DATES_MISSING', fieldNames: ['fiscalPeriodEnd'], withheld: false }
        ] });
    });

    it('screens a large provider batch before validating supported financial rows', () => {
        const unsupported = { lineItem: 'unmapped fixture line' };
        const parsed = tickerngFinancialResponse.parse({ symbol: 'DANGCEM', scope: 'group', items: [
            ...Array.from({ length: 11_057 }, () => unsupported),
            { lineItem: 'revenue', value: '15', unit: 'NGN', period: '2025' }
        ] });
        const result = normalizeFinancialBatch(parsed, { companyId: 'company-id', selection: query });
        expect(result.drafts).toMatchObject([{ value: '15' }]);
        expect(result.ignoredRows).toBe(11_057);
    });

    it('rejects mismatched row tickers even in an envelope for the requested ticker', () => {
        const payload = { symbol: 'GTCO', items: [{ symbol: 'MTNN', lineItem: 'inventory' }] };
        expect(() => readTickerngBatch(payload, 'GTCO', 'group')).toThrow(
            expect.objectContaining({ errorCode: 'FINANCIAL_PROVIDER_INVALID_RESPONSE' }));
    });
});
