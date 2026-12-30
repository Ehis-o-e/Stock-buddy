import { z } from 'zod';
import { financialDate, isFullFiscalYear, previousFinancialDate, type FiscalCalendar } from './financial-period';

const monthNumbers = new Map([
    ['jan', '01'], ['feb', '02'], ['mar', '03'], ['apr', '04'], ['may', '05'], ['jun', '06'],
    ['jul', '07'], ['aug', '08'], ['sep', '09'], ['oct', '10'], ['nov', '11'], ['dec', '12']
]);
const monthNames = new Set(('january february march april may june july august september sept october november december').split(' '));
const spelledDurations = new Map([['three', 3], ['six', 6], ['nine', 9], ['twelve', 12], ['eighteen', 18]]);
const isoDate = z.iso.date();

// Accept day-month-year dates with an explicit four-digit year and month name.
const writtenDate = /^(\d{1,2})[ -]([a-z]+)[ -]([1-9]\d{3})$/;
const writtenMonth = /^([a-z]+)[ -]([1-9]\d{3})$/;
const leadingDescription = /^(?:(?:and |for |the |unaudited |audited |interim |as at |as of |period ended |year ended |quarter ended )+)/;
const writtenDuration = /^(\d{1,2}|three|six|nine|twelve|eighteen)[ -]months?\b(?: ended\b)?\s*/;

/** Evidence in the original column label. A partial date retains only its stated precision. */
export type PeriodLabel = { original: string; months: number | null } & (
    { precision: 'DAY'; end: string } |
    { precision: 'MONTH'; end: string } |
    { precision: 'YEAR'; end: string } |
    { precision: 'UNKNOWN'; end: null }
);

/** Extract an end date and duration from known statement labels. Missing or invalid parts stay unknown. */
export function parsePeriodLabel(label: string): PeriodLabel {
    const normalized = label.trim().toLowerCase().replace(/\s+/g, ' ')
        .replace(/(?:\s+restated\*?|\*+)$/, '').trim().replace(leadingDescription, '');
    const duration = writtenDuration.exec(normalized);
    const months = duration ? spelledDurations.get(duration[1]) ?? Number(duration[1]) : null;
    const rest = duration ? normalized.slice(duration[0].length) : normalized;
    if (/\bmonths?\b/.test(rest)) return { original: label, months: null, precision: 'UNKNOWN', end: null };
    const date = writtenDate.exec(rest);
    const month = date ? readMonth(date[2]) : null;
    const dateText = date && month ? `${date[3]}-${month}-${date[1].padStart(2, '0')}` : rest;
    const evidence = { original: label, months: months === 0 ? null : months };
    if (isoDate.safeParse(dateText).success) return { ...evidence, precision: 'DAY', end: dateText };

    const monthLabel = writtenMonth.exec(rest);
    const partialMonth = monthLabel ? readMonth(monthLabel[1]) : null;
    if (monthLabel && partialMonth) return { ...evidence, precision: 'MONTH', end: `${monthLabel[2]}-${partialMonth}` };
    if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(rest)) return { ...evidence, precision: 'MONTH', end: rest };
    if (/^(?:fy[ -]?)?[1-9]\d{3}$/.test(rest)) return { ...evidence, precision: 'YEAR', end: rest.slice(-4) };
    return { ...evidence, precision: 'UNKNOWN', end: null };
}

/** Resolve an explicit duration ending on a confirmed fiscal quarter boundary to an inclusive date range. */
export function resolveFlowPeriod(label: PeriodLabel, calendar: FiscalCalendar): ResolvedFlowPeriod | null {
    if (label.precision !== 'DAY' || !label.months || !calendar.start.endsWith('-01') ||
        !isoDate.safeParse(calendar.start).success || !isoDate.safeParse(calendar.end).success ||
        !isFullFiscalYear(calendar.start, calendar.end)) return null;

    const endMonth = monthIndex(label.end);
    const firstMonth = monthIndex(calendar.start);
    const elapsedMonths = endMonth - firstMonth + 1;
    if (elapsedMonths < 3 || elapsedMonths > 12 || elapsedMonths % 3 !== 0 ||
        (label.months !== 3 && label.months !== elapsedMonths)) return null;

    const start = addMonths(calendar.start, elapsedMonths - label.months);
    const end = previousFinancialDate(addMonths(calendar.start, elapsedMonths));
    if (label.end !== end) return null;
    return { start, end, fiscalYear: calendar.fiscalYear, quarter: elapsedMonths / 3,
        kind: label.months === 12 ? 'FULL_YEAR' : label.months === 3 ? 'QUARTER' : 'YEAR_TO_DATE' };
}

type ResolvedFlowPeriod = {
    start: string;
    end: string;
    fiscalYear: number;
    quarter: number;
    kind: 'FULL_YEAR' | 'QUARTER' | 'YEAR_TO_DATE';
};

/** Accept known month names and abbreviations before mapping them to a numeric month. */
function readMonth(word: string) {
    return word.length === 3 || monthNames.has(word) ? monthNumbers.get(word.slice(0, 3)) : undefined;
}

/** Compare months across calendar years without letting day-of-month arithmetic affect the offset. */
function monthIndex(date: string) {
    return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
}

/** Offset the first day of a calendar month, which exists in every resulting month. */
function addMonths(firstDay: string, months: number) {
    const date = new Date(firstDay);
    date.setUTCMonth(date.getUTCMonth() + months);
    return financialDate(date)!;
}
