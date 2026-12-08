import { describe, expect, it } from 'vitest';
import { normalizeFinancialLines } from '../../../src/modules/financials/financial.service';
import { financialQuery, tickerngFinancialResponse } from '../../../src/modules/financials/financial.schema';

const query = financialQuery.parse({ year: '2025' });

function normalize(line: Record<string, unknown>) {
    const parsed = tickerngFinancialResponse.parse({
        symbol: 'MTNN', period: 'FY2025', periodType: 'FY', scope: 'group', ...line
    });
    return normalizeFinancialLines('company-id', query, parsed, []);
}

describe('Financial normalization', () => {
    it('converts NGN millions to base naira without losing the reported amount', () => {
        const [metric] = normalize({
            lineItem: 'revenue', value: '3500', unit: 'NGN million', naira: '3500000000', checks: 'ok'
        });

        expect(metric).toMatchObject({
            metricCode: 'REVENUE', value: '3500000000', reportedValue: '3500',
            currency: 'NGN', reportedUnit: 'NGN million', periodType: 'FY', flowType: 'FLOW'
        });
    });

    it('preserves negative values and high decimal precision', () => {
        const [loss] = normalize({
            lineItem: 'profit_after_tax', value: '-1250', unit: "N'000", checks: 'ok'
        });
        const [cash] = normalize({
            lineItem: 'net_cash_from_operating_activities', value: '0.123456789012345678', unit: 'NGN', checks: 'unverified'
        });

        expect(loss.value).toBe('-1250000');
        expect(cash.value).toBe('0.123456789012345678');
        expect(cash.verificationStatus).toBe('UNVERIFIED');
        expect(cash.providerCheckStatus).toBe('UNVERIFIED');
    });

    it('does not infer unsupported lines or missing values', () => {
        expect(normalize({ lineItem: 'earnings_per_share', value: '4', unit: 'NGN' })).toEqual([]);
        expect(tickerngFinancialResponse.safeParse({
            symbol: 'MTNN', lineItem: 'revenue', unit: 'NGN', period: 'FY2025'
        }).success).toBe(false);
    });

    it('rejects an unsupported unit instead of applying an assumed scale', () => {
        expect(() => normalize({ lineItem: 'total_assets', value: '10', unit: 'NGN bags' }))
            .toThrow('TickerNG returned an unsupported financial unit');
    });

    it('accepts TickerNG financial envelopes and its abbreviated units', () => {
        const parsed = tickerngFinancialResponse.parse({
            symbol: 'MTNN', status: 'ok', items: [{
                lineItem: 'total_assets', label: 'Total assets', value: 10, unit: "N'm", naira: 10000000,
                checks: 'unchecked', statement: 'balance', scope: 'group', period: '2025',
                source: { sourceUrl: 'https://example.com/report.pdf', page: 3, rowText: 'Total assets' }
            }]
        });
        const [metric] = normalizeFinancialLines('company-id', query, parsed, []);

        expect(metric).toMatchObject({
            metricCode: 'TOTAL_ASSETS', value: '10000000', reportedValue: '10',
            providerCheckStatus: 'UNVERIFIED', sourcePageNumber: 3,
            providerSourceUrl: 'https://example.com/report.pdf', sourceRow: 'Total assets'
        });
    });
});
