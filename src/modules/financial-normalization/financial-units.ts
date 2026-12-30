/// <reference lib="es2022.intl" />
import { Prisma, type FinancialUnitKind } from '@prisma/client';

type Unit = { kind: FinancialUnitKind; currency: string | null; exponent: number };

const namedScales = new Map([
    ['THOUSAND', 3], ['THOUSANDS', 3], ['MILLION', 6], ['MILLIONS', 6],
    ['BILLION', 9], ['BILLIONS', 9], ['TRILLION', 12], ['TRILLIONS', 12]
]);
const abbreviatedScales = new Map([
    ['', 0], ['K', 3], ['000', 3], ['M', 6], ['000000', 6],
    ['BN', 9], ['000000000', 9], ['000000000000', 12]
]);
const currencies = new Set(Intl.supportedValuesOf('currency'));
const nairaPrefixes = ['NAIRA', 'NGN', '\u20A6', 'N'];

const shareUnits = new Map([
    ['SHARE', 0], ['SHARES', 0], ['THOUSAND SHARES', 3], ['THOUSANDS OF SHARES', 3], ['SHARES IN THOUSANDS', 3],
    ['MILLION SHARES', 6], ['MILLIONS OF SHARES', 6], ['SHARES IN MILLIONS', 6],
    ['BILLION SHARES', 9], ['BILLIONS OF SHARES', 9], ['SHARES IN BILLIONS', 9],
    ['TRILLION SHARES', 12], ['TRILLIONS OF SHARES', 12], ['SHARES IN TRILLIONS', 12]
]);
const ratioUnits = new Map([
    ['%', -2], ['PERCENT', -2], ['PER CENT', -2], ['PERCENTAGE', -2], ['FRACTION', 0], ['DECIMAL FRACTION', 0]
]);
const perShareSuffixes = [
    ' PER SHARE', ' PER SHARES', ' PER ORDINARY SHARE', ' PER ORDINARY SHARES', ' PER COMMON SHARE', ' PER COMMON SHARES'
];

/** Identify the dimension and scale from the reported unit. A currency code alone supplies no share or ratio scale. */
export function readFinancialUnit(reportedUnit: string, currency?: string | null): Unit | null {
    const label = reportedUnit.normalize('NFKC').trim().toUpperCase().replace(/\s+/g, ' ');
    const shares = shareUnits.get(label);
    const ratio = ratioUnits.get(label);
    if (shares !== undefined) return currency ? null : { kind: 'SHARES', currency: null, exponent: shares };
    if (ratio !== undefined) return currency ? null : { kind: 'RATIO', currency: null, exponent: ratio };
    const currencyLabel = label.split('/').map((part) => part.trim()).join(' PER ');
    const perShare = perShareSuffixes.find((suffix) => currencyLabel.endsWith(suffix));
    const kind = perShare ? 'CURRENCY_PER_SHARE' : 'CURRENCY';
    const amount = perShare ? currencyLabel.slice(0, -perShare.length) : currencyLabel;
    const parsed = readCurrencyUnit(amount, currency);
    return parsed ? { kind, ...parsed } : null;
}

/** Reapply the dimension and conversion rules before an older or imported fact can feed analysis. */
export function hasConsistentFinancialUnit(reportedUnit: string, currency: string | null, reportedValue: Prisma.Decimal,
    value: Prisma.Decimal, kind: FinancialUnitKind = 'CURRENCY') {
    const unit = readFinancialUnit(reportedUnit, currency);
    return unit !== null && unit.kind === kind && unit.currency === currency && scaleAmount(reportedValue, unit.exponent).eq(value);
}

/** Check bounds before constructing a fixed-scale database value from untrusted input. */
export function fitsFinancialDecimal(value: Prisma.Decimal) {
    return value.isFinite() && value.e < 45 && value.decimalPlaces() <= 20;
}

/** Shift the decimal point exactly without rounding through floating-point arithmetic. */
export function scaleAmount(amount: Prisma.Decimal, exponent: number) {
    return new Prisma.Decimal(`${amount.toFixed()}e${exponent}`);
}

/** Read the currency's name, code, or symbol and reject contradictory explicit currency metadata. */
function readCurrencyUnit(label: string, currency?: string | null) {
    const unit = label.replace(/[\s',\u2019]/g, '');
    if (unit === 'KOBO' || unit === 'KOBOS') {
        return currency && currency !== 'NGN' ? null : { currency: 'NGN', exponent: -2 };
    }

    const explicitCode = unit.slice(0, 3);
    const prefix = currencies.has(explicitCode) ? explicitCode : nairaPrefixes.find((name) => unit.startsWith(name));
    const namedCurrency = prefix && nairaPrefixes.includes(prefix) ? 'NGN' : prefix;
    if (currency && (!currencies.has(currency) || (namedCurrency && currency !== namedCurrency))) return null;
    const code = namedCurrency ?? currency;
    if (!code) return null;
    const suffix = prefix ? unit.slice(prefix.length) : unit;
    const exponent = namedScales.get(suffix) ?? (prefix ? abbreviatedScales.get(suffix) : undefined);
    return exponent === undefined ? null : { currency: code, exponent };
}
