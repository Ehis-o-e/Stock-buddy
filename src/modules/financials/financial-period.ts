import type { FinancialPeriodType } from '../financial-normalization/financial-metric.schema';

export const initialFiscalYearCount = 5;

export type FiscalYearWindow = { firstYear: number; lastYear: number };

/** One filing-confirmed fiscal year with inclusive ISO dates and calendar-month quarter boundaries. */
export type FiscalCalendar = { fiscalYear: number; start: string; end: string };

/** Anchor the default window to the latest annual observation. Use the latest reported year if annual labels are absent. */
export function initialFiscalWindow(rows: readonly { fiscalYear: number | null; periodType: FinancialPeriodType }[],
    fixedEnd?: number): FiscalYearWindow | null {
    let latestAnnual = 0;
    let latestReported = 0;
    for (const { fiscalYear, periodType } of rows) {
        if (fiscalYear === null) continue;
        latestReported = Math.max(latestReported, fiscalYear);
        if (periodType === 'FY') latestAnnual = Math.max(latestAnnual, fiscalYear);
    }
    const lastYear = fixedEnd ?? (latestAnnual || latestReported);
    return lastYear ? { firstYear: Math.max(1, lastYear - initialFiscalYearCount + 1), lastYear } : null;
}

/** Exposes the stored UTC calendar date without inferring a date from a fiscal label. */
export function financialDate(date: Date | null) {
    return date?.toISOString().slice(0, 10) ?? null;
}

/** Returns the previous UTC calendar day, which can be the opening balance's preceding close. */
export function previousFinancialDate(date: string) {
    const day = new Date(date);
    day.setUTCDate(day.getUTCDate() - 1);
    return financialDate(day)!;
}

/** Compares month and day across a given number of whole fiscal years. */
export function sameFiscalAnniversary(earlier: string, later: string, years: number) {
    return earlier.slice(5) === later.slice(5) && Number(later.slice(0, 4)) - Number(earlier.slice(0, 4)) === years;
}

/** A calendar-month fiscal year ends on the day before the next anniversary of its start. */
export function isFullFiscalYear(start: string | null, end: string | null) {
    if (!start || !end) return false;
    const nextDay = new Date(end);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    return sameFiscalAnniversary(start, financialDate(nextDay)!, 1);
}


