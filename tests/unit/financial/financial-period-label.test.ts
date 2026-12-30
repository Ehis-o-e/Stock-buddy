import { describe, expect, it } from 'vitest';
import { parsePeriodLabel, resolveFlowPeriod } from '../../../src/modules/financials/financial-period-label';

describe('financial period labels', () => {
    it.each([
        ['3 Months 30 September 2026', 3, 'DAY', '2026-09-30'],
        ['9 months ended 30 Sept 2026', 9, 'DAY', '2026-09-30'],
        ['For the three months ended 30-Sep-2026', 3, 'DAY', '2026-09-30'],
        ['Interim 12 Months 31 December 2025', 12, 'DAY', '2025-12-31'],
        ['30 September 2026', null, 'DAY', '2026-09-30'],
        ['Sep-2026', null, 'MONTH', '2026-09'],
        ['FY2025', null, 'YEAR', '2025'],
        ['9 months ended 30 2024', 9, 'UNKNOWN', null],
        ['3 months ended 31 February 2026', 3, 'UNKNOWN', null],
        ['3 Months 30 September 2026 and 9 Months 30 September 2026', null, 'UNKNOWN', null],
        ['col 1', null, 'UNKNOWN', null]
    ])('preserves and parses %s', (original, months, precision, end) => {
        expect(parsePeriodLabel(original)).toEqual({ original, months, precision, end });
    });
});

describe('resolving a flow against a fiscal calendar', () => {
    const mtnCalendar = { fiscalYear: 2026, start: '2026-01-01', end: '2026-12-31' };

    it('distinguishes MTN quarter-only and year-to-date rows with the same end date', () => {
        expect(resolveFlowPeriod(parsePeriodLabel('3 months ended 30 Sept 2026'), mtnCalendar)).toEqual({
            start: '2026-07-01', end: '2026-09-30', fiscalYear: 2026, quarter: 3, kind: 'QUARTER'
        });
        expect(resolveFlowPeriod(parsePeriodLabel('9 months ended 30 Sept 2026'), mtnCalendar)).toEqual({
            start: '2026-01-01', end: '2026-09-30', fiscalYear: 2026, quarter: 3, kind: 'YEAR_TO_DATE'
        });
    });

    it('uses the stated fiscal year for a Guinness year starting the prior July', () => {
        const calendar = { fiscalYear: 2025, start: '2024-07-01', end: '2025-06-30' };
        expect(resolveFlowPeriod(parsePeriodLabel('9 months ended 31 March 2025'), calendar)).toEqual({
            start: '2024-07-01', end: '2025-03-31', fiscalYear: 2025, quarter: 3, kind: 'YEAR_TO_DATE'
        });
        expect(resolveFlowPeriod(parsePeriodLabel('12 months ended 30 June 2025'), calendar)).toMatchObject({
            start: '2024-07-01', end: '2025-06-30', kind: 'FULL_YEAR'
        });
    });

    it.each(['Sep-2026', '30 September 2026', '6 months ended 30 September 2026', '3 months ended 29 September 2026'])(
        'leaves %s unresolved with the calendar alone', (label) => {
            expect(resolveFlowPeriod(parsePeriodLabel(label), mtnCalendar)).toBeNull();
        });

    it('leaves the Guinness transition period for direct filing review', () => {
        const calendar = { fiscalYear: 2025, start: '2024-07-01', end: '2025-12-31' };
        expect(resolveFlowPeriod(parsePeriodLabel('18 months ended 31 December 2025'), calendar)).toBeNull();
    });
});
