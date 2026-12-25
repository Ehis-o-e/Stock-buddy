import { Prisma } from '@prisma/client';
import { sameFiscalAnniversary } from '../financials/financial-period';
import type { FinancialStatementBasis, HistoricalFact } from '../financials/financial.schema';
import type { HistoricalInputs, OperandSlot } from './analysis-inputs';
import type { CalculationId, CalculationIssue, CalculationResult, CalculationWarning, FiscalWindow,
    GapReason, MissingInput } from './analysis.schema';

const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_EVEN });

/** Bump when a formula, input eligibility rule, or percentage precision changes. */
export const formulaSetVersion = '1';

const expressions: Record<CalculationId, string> = {
    revenue_growth: '100 × (current revenue − previous revenue) / previous revenue',
    net_income_growth: '100 × (current total net income − previous total net income) / previous total net income',
    basic_eps_growth: '100 × (current basic EPS − previous basic EPS) / previous basic EPS',
    diluted_eps_growth: '100 × (current diluted EPS − previous diluted EPS) / previous diluted EPS',
    gross_margin: '100 × gross profit / revenue',
    operating_margin: '100 × operating EBIT / revenue',
    ebitda_margin: '100 × EBITDA / revenue',
    net_margin: '100 × total net income / revenue',
    roa: '100 × total net income / ((opening total assets + closing total assets) / 2)',
    roe: '100 × ordinary earnings / ((opening ordinary equity + closing ordinary equity) / 2)',
    revenue_cagr: '100 × ((ending revenue / starting revenue) ^ (1 / elapsed fiscal years) − 1)'
};

type Derivation = NonNullable<CalculationResult['derivation']>;
type Outcome = Pick<Extract<CalculationResult, { status: 'CALCULATED' }>, 'status' | 'value'> & {
    warnings?: CalculationWarning[]; derivation?: Derivation;
} | Pick<Extract<CalculationResult, { status: 'UNAVAILABLE' }>, 'status' | 'value' | 'issues' | 'missing'> & {
    warnings?: CalculationWarning[];
} | Pick<Extract<CalculationResult, { status: 'INVALID' }>, 'status' | 'value' | 'issues'>;

/** Evaluate each annual formula independently. Percentages are rounded only for the response. */
export function calculateHistory(inputs: HistoricalInputs, scope: FinancialStatementBasis) {
    const results = inputs.years.flatMap(({ period, operands }, index) => {
        const previous = inputs.years[index - 1];
        const prior = previous?.operands ?? inputs.preceding;
        const comparison = previous?.period ?? inputs.coverage.comparisonPeriod;
        return [
            growth('revenue_growth', period, comparison, scope, operands.revenue, prior.revenue),
            growth('net_income_growth', period, comparison, scope, operands.netIncome, prior.netIncome),
            growth('basic_eps_growth', period, comparison, scope, operands.basicEps, prior.basicEps),
            growth('diluted_eps_growth', period, comparison, scope, operands.dilutedEps, prior.dilutedEps),
            margin('gross_margin', period, scope, 'grossProfit', operands.grossProfit, operands.revenue),
            margin('operating_margin', period, scope, 'operatingEbit', operands.operatingEbit, operands.revenue),
            ebitdaMargin(period, scope, operands),
            margin('net_margin', period, scope, 'netIncome', operands.netIncome, operands.revenue),
            returnOnBalance('roa', period, scope, operands.netIncome, operands.openingAssets, operands.closingAssets),
            returnOnBalance('roe', period, scope, operands.ordinaryEarnings, operands.openingEquity, operands.closingEquity)
        ];
    });
    return { results, revenueCagr: revenueCagr(inputs.years, scope) };
}

/** Check each pair's fiscal anniversary and apply the sign policy for its growth measure. */
function growth(id: 'revenue_growth' | 'net_income_growth' | 'basic_eps_growth' | 'diluted_eps_growth',
    period: FiscalWindow, comparison: FiscalWindow | null, scope: FinancialStatementBasis,
    current: OperandSlot, previous: OperandSlot) {
    return evaluate(id, period, scope, { current, previous }, (facts) => {
        if (!period.start || !comparison?.start || !sameFiscalAnniversary(comparison.start, period.start, 1)) {
            return unavailable([missing('previous', previous, 'PERIOD_UNCONFIRMED')]);
        }
        const end = new Decimal(facts.current.value);
        const base = new Decimal(facts.previous.value);
        if (id === 'revenue_growth') {
            if (base.lte(0)) return invalid('NONPOSITIVE_BASE');
            if (end.lt(0)) return invalid('NEGATIVE_REVENUE');
        } else {
            if (base.isZero()) return unavailable([], ['ZERO_EARNINGS_BASE']);
            if (base.lt(0) && end.gt(0)) return unavailable([], [], ['TURNAROUND']);
            if (base.lt(0)) return invalid('NEGATIVE_EARNINGS_BASE');
        }
        return percentage(end.minus(base).div(base), end.lt(0) ? ['PROFIT_TO_LOSS'] : []);
    }, comparison);
}

/** Annualize the two requested revenue endpoints across elapsed whole fiscal years. */
function revenueCagr(years: HistoricalInputs['years'], scope: FinancialStatementBasis) {
    const first = years[0];
    const last = years[years.length - 1];
    if (!first || !last) return null;
    const { period } = last;
    const start = first.operands.revenue;
    const end = last.operands.revenue;
    const elapsed = period.fiscalYear - first.period.fiscalYear;
    if (!elapsed) {
        return evaluate('revenue_cagr', period, scope, {}, () =>
            unavailable([missing('start', start, 'INSUFFICIENT_YEAR_SPAN')]), first.period);
    }
    return evaluate('revenue_cagr', period, scope, { start, end }, (facts) => {
        const firstStart = first.period.start;
        if (!firstStart || !period.start || !sameFiscalAnniversary(firstStart, period.start, elapsed)) {
            return unavailable([missing('start', start, 'PERIOD_UNCONFIRMED')]);
        }
        const intervening = years.slice(1, -1);
        const changedCalendar = intervening.find(({ period: candidate }) => candidate.start &&
            !sameFiscalAnniversary(firstStart, candidate.start, candidate.fiscalYear - first.period.fiscalYear));
        if (changedCalendar) return unavailable([missing('intervening', changedCalendar.operands.revenue, 'PERIOD_UNCONFIRMED')]);
        const beginning = new Decimal(facts.start.value);
        const ending = new Decimal(facts.end.value);
        if (beginning.lte(0) || ending.lte(0)) return invalid('NONPOSITIVE_BASE');
        const comparableInterveningYears = intervening.every(({ operands }) =>
            operands.revenue.fact?.currency === facts.start.currency);
        const rate = ending.div(beginning).pow(new Decimal(1).div(elapsed)).minus(1);
        return percentage(rate, comparableInterveningYears ? [] : ['INTERVENING_YEARS_MISSING']);
    }, first.period);
}

/** Match a reported income subtotal with positive revenue from the same fiscal window. */
function margin(id: 'gross_margin' | 'operating_margin' | 'ebitda_margin' | 'net_margin',
    period: FiscalWindow, scope: FinancialStatementBasis, role: string, numerator: OperandSlot, revenue: OperandSlot) {
    return evaluate(id, period, scope, { [role]: numerator, revenue }, (facts) =>
        divideByRevenue(new Decimal(facts[role].value), facts.revenue));
}

/** Prefer reported EBITDA. A derivation keeps its operating EBIT and included D&A identifiable. */
function ebitdaMargin(period: FiscalWindow, scope: FinancialStatementBasis,
    { ebitda, ebitdaComponents, operatingEbit, revenue }: HistoricalInputs['years'][number]['operands']) {
    if (!ebitdaComponents) return margin('ebitda_margin', period, scope, 'ebitda', ebitda, revenue);
    const result = evaluate('ebitda_margin', period, scope, { operatingEbit, ...ebitdaComponents, revenue }, (facts) => {
        const depreciation = new Decimal(facts.depreciation.value);
        const amortisation = new Decimal(facts.amortisation.value);
        if (depreciation.lt(0) || amortisation.lt(0)) return invalid('NEGATIVE_DEPRECIATION_OR_AMORTISATION');
        const total = new Decimal(facts.operatingEbit.value).plus(depreciation).plus(amortisation);
        return divideByRevenue(total, facts.revenue, {
            expression: 'operating EBIT + included depreciation + included amortisation',
            value: total.toFixed(), currency: facts.revenue.currency!
        });
    });
    return result.status === 'UNAVAILABLE' ? { ...result, missing: [missing('ebitda', ebitda), ...result.missing] } : result;
}

/** Divide the compatible earnings by the average of two strictly positive balance-sheet observations. */
function returnOnBalance(id: 'roa' | 'roe', period: FiscalWindow, scope: FinancialStatementBasis,
    earnings: OperandSlot, opening: OperandSlot, closing: OperandSlot) {
    return evaluate(id, period, scope, { earnings, opening, closing }, (facts) => {
        const first = new Decimal(facts.opening.value);
        const last = new Decimal(facts.closing.value);
        if (first.lte(0) || last.lte(0)) return invalid(id === 'roa' ? 'NONPOSITIVE_ASSETS' : 'NONPOSITIVE_EQUITY');
        return percentage(new Decimal(facts.earnings.value).div(first.plus(last).div(2)));
    });
}

/** Apply the common positive denominator policy to reported and derived margins. */
function divideByRevenue(numerator: Prisma.Decimal, revenue: HistoricalFact, derivation?: Derivation): Outcome {
    const denominator = new Decimal(revenue.value);
    return denominator.lte(0) ? invalid('NONPOSITIVE_BASE') : percentage(numerator.div(denominator), [], derivation);
}

/** Attach the operands and stop before arithmetic when a slot is missing or incompatible. */
function evaluate<Slots extends Record<string, OperandSlot>>(id: CalculationId, period: FiscalWindow,
    scope: FinancialStatementBasis, slots: Slots, compute: (facts: { [Key in keyof Slots]: HistoricalFact }) => Outcome,
    comparisonPeriod: FiscalWindow | null = null): CalculationResult {
    const entries = Object.entries(slots);
    const bound = entries.flatMap(([role, slot]) => slot.fact ? [{ role, fact: slot.fact, candidates: slot.candidates }] : []);
    const gaps = entries.flatMap(([role, slot]) => slot.fact ? [] : [missing(role, slot)]);
    const first = bound[0]?.fact;
    let outcome: Outcome;
    if (gaps.length) outcome = unavailable(gaps);
    else if (first && bound.some(({ fact }) => fact.companyId !== first.companyId || fact.statementBasis !== scope ||
        fact.currency !== first.currency || fact.unit !== first.unit || fact.shareBasis !== first.shareBasis)) {
        outcome = invalid('INCOMPATIBLE_INPUTS');
    } else {
        const facts = Object.fromEntries(bound.map(({ role, fact }) => [role, fact])) as { [Key in keyof Slots]: HistoricalFact };
        outcome = compute(facts);
    }
    const warnings = 'warnings' in outcome && outcome.warnings ? [...outcome.warnings] : [];
    if (bound.some(({ fact }) => fact.verificationStatus === 'UNVERIFIED')) warnings.push('UNVERIFIED_INPUT');
    if (bound.some(({ fact }) => fact.scopeEvidence === 'STORED_TAG')) warnings.push('SCOPE_FROM_STORED_TAG');
    return {
        ...outcome, resultId: `${period.fiscalYear}:${id}`, calculationId: id,
        formula: { version: formulaSetVersion, expression: expressions[id] }, period, comparisonPeriod, scope, unit: 'PERCENT',
        inputs: bound.map(({ role, fact, candidates }) => ({ role, inputId: fact.id,
            corroboratingInputIds: candidates.filter((entry) => entry.id !== fact.id && entry.value === fact.value)
                .map((entry) => entry.id) })),
        warnings, derivation: 'derivation' in outcome ? outcome.derivation ?? null : null
    };
}

/** Name the unfilled operand and retain the candidate IDs available for inspection. */
function missing(role: string, slot: OperandSlot, reason: GapReason = slot.reason ?? 'NO_RECORD'): MissingInput {
    return { role, code: slot.code, fiscalYear: slot.fiscalYear, start: slot.start, end: slot.end, reason,
        candidateIds: slot.candidates.map(({ id }) => id) };
}

/** Serialize percentages at up to 20 decimal places, with half-even rounding and no signed zero. */
function percentage(ratio: Prisma.Decimal, warnings: CalculationWarning[] = [], derivation?: Derivation): Outcome {
    return { status: 'CALCULATED', value: ratio.times(100).toDecimalPlaces(20).toFixed(), warnings, derivation };
}

/** Missing evidence and undefined earnings growth carry a null percentage. */
function unavailable(gaps: MissingInput[], issues: CalculationIssue[] = [], warnings: CalculationWarning[] = []): Outcome {
    return { status: 'UNAVAILABLE', value: null, missing: gaps, issues, warnings };
}

/** A proven hard rule failure carries a machine-readable issue. */
function invalid(issue: CalculationIssue): Outcome {
    return { status: 'INVALID', value: null, issues: [issue] };
}
