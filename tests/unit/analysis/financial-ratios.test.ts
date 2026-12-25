import { describe, expect, it } from 'vitest';
import { selectInputs } from '../../../src/modules/analysis/analysis-inputs';
import type { CalculationId } from '../../../src/modules/analysis/analysis.schema';
import { calculateHistory } from '../../../src/modules/analysis/financial-ratios';
import type { HistoricalFact } from '../../../src/modules/financials/financial.schema';
import { annualFact, fixtureCompanyId, fixtureHistory } from '../../fixtures/analysis-history';

/** Evaluate the same typed inputs used by the analysis service. */
function evaluateFixture(facts: HistoricalFact[], years = 2, basis: HistoricalFact['statementBasis'] = 'CONSOLIDATED') {
    const analysis = calculateHistory(selectInputs(fixtureCompanyId, { years, basis }, fixtureHistory(facts)), basis);
    return { ...analysis, at: (calculationId: CalculationId, fiscalYear = 2025) => analysis.results.find((result) =>
        result.calculationId === calculationId && result.period.fiscalYear === fiscalYear) };
}

describe('historical analysis formulas', () => {
    it('uses the preceding fiscal year for growth and exact decimal strings for large inputs', () => {
        const result = evaluateFixture([
            annualFact('REVENUE', 2023, '750'), annualFact('REVENUE', 2024, '1500'),
            annualFact('REVENUE', 2025, '2300')
        ]);
        expect(result.at('revenue_growth', 2024)).toMatchObject({ status: 'CALCULATED', value: '100',
            inputs: [{ role: 'current', inputId: 'REVENUE-2024' }, { role: 'previous', inputId: 'REVENUE-2023' }] });
        expect(result.at('revenue_growth')).toMatchObject({ value: '53.33333333333333333333', unit: 'PERCENT' });
        expect(evaluateFixture([
            annualFact('REVENUE', 2024, '100000000000000000000000000000.01'),
            annualFact('REVENUE', 2025, '125000000000000000000000000000.0125')
        ]).at('revenue_growth')).toMatchObject({ value: '25' });
        expect(evaluateFixture([
            annualFact('REVENUE', 2024, '0'), annualFact('REVENUE', 2025, '25')
        ]).at('revenue_growth')).toMatchObject({ status: 'INVALID', issues: ['NONPOSITIVE_BASE'] });
    });

    it('keeps earnings transitions separate from ordinary growth and uses matching EPS variants', () => {
        const result = evaluateFixture([
            annualFact('TOTAL_NET_INCOME', 2023, '0'), annualFact('TOTAL_NET_INCOME', 2024, '10'),
            annualFact('TOTAL_NET_INCOME', 2025, '-5'), annualFact('BASIC_EPS', 2024, '-2'),
            annualFact('BASIC_EPS', 2025, '1'), annualFact('DILUTED_EPS', 2024, '-1'),
            annualFact('DILUTED_EPS', 2025, '-2')
        ]);
        expect(result.at('net_income_growth', 2024)).toMatchObject({ status: 'UNAVAILABLE', value: null,
            issues: ['ZERO_EARNINGS_BASE'] });
        expect(result.at('net_income_growth')).toMatchObject({ status: 'CALCULATED', value: '-150',
            warnings: ['PROFIT_TO_LOSS', 'UNVERIFIED_INPUT'] });
        expect(result.at('basic_eps_growth')).toMatchObject({ status: 'UNAVAILABLE', value: null,
            warnings: ['TURNAROUND', 'UNVERIFIED_INPUT'] });
        expect(result.at('diluted_eps_growth')).toMatchObject({ status: 'INVALID', issues: ['NEGATIVE_EARNINGS_BASE'] });
        expect(evaluateFixture([annualFact('BASIC_EPS', 2024, '1'), annualFact('BASIC_EPS', 2025, '0', {
            shareBasis: 'Incompatible split basis'
        })]).at('basic_eps_growth')).toMatchObject({ status: 'INVALID', issues: ['INCOMPATIBLE_INPUTS'] });
        expect(evaluateFixture([annualFact('DILUTED_EPS', 2024, '1'), annualFact('DILUTED_EPS', 2025, '0')])
            .at('diluted_eps_growth')).toMatchObject({ status: 'CALCULATED', value: '-100' });
    });

    it('uses reported margins independently and records an EBITDA derivation when its components match', () => {
        const facts = [annualFact('REVENUE', 2025, '200'), annualFact('GROSS_PROFIT', 2025, '80'),
            annualFact('OPERATING_EBIT', 2025, '40'), annualFact('DEPRECIATION_IN_EBIT', 2025, '10'),
            annualFact('AMORTISATION_IN_EBIT', 2025, '5'), annualFact('TOTAL_NET_INCOME', 2025, '-20')];
        const result = evaluateFixture(facts);
        expect(result.at('gross_margin')?.value).toBe('40');
        expect(result.at('operating_margin')?.value).toBe('20');
        expect(result.at('net_margin')?.value).toBe('-10');
        expect(result.at('ebitda_margin')).toMatchObject({ status: 'CALCULATED', value: '27.5',
            derivation: { value: '55', currency: 'NGN' }, inputs: [
                { role: 'operatingEbit', inputId: 'OPERATING_EBIT-2025' },
                { role: 'depreciation', inputId: 'DEPRECIATION_IN_EBIT-2025' },
                { role: 'amortisation', inputId: 'AMORTISATION_IN_EBIT-2025' }, { role: 'revenue' }
            ] });
        expect(evaluateFixture([...facts, annualFact('EBITDA', 2025, '60')]).at('ebitda_margin'))
            .toMatchObject({ status: 'CALCULATED', value: '30', derivation: null });
        const limited = evaluateFixture(facts.filter((fact) => fact.definition !== 'AMORTISATION_IN_EBIT'));
        expect(limited.at('ebitda_margin')).toMatchObject({ status: 'UNAVAILABLE', value: null });
        expect(limited.at('operating_margin')?.value).toBe('20');
    });

    it('pairs total and ordinary earnings with their own dated balance sheets', () => {
        const facts = [annualFact('TOTAL_NET_INCOME', 2025, '20'), annualFact('ORDINARY_NET_INCOME', 2025, '12'),
            annualFact('TOTAL_ASSETS', 2024, '100'), annualFact('TOTAL_ASSETS', 2025, '300'),
            annualFact('ORDINARY_EQUITY', 2024, '50'), annualFact('ORDINARY_EQUITY', 2025, '70')];
        expect(evaluateFixture(facts).at('roa')).toMatchObject({ status: 'CALCULATED', value: '10' });
        expect(evaluateFixture(facts).at('roe')).toMatchObject({ status: 'CALCULATED', value: '20' });
        expect(evaluateFixture(facts.filter((fact) => fact.definition !== 'ORDINARY_NET_INCOME')).at('roe'))
            .toMatchObject({ status: 'UNAVAILABLE', missing: [{ code: 'ORDINARY_NET_INCOME' }] });
        const wrongDate = facts.map((fact) => fact.id === 'TOTAL_ASSETS-2024' ? { ...fact, periodEnd: '2024-11-30' } : fact);
        expect(evaluateFixture(wrongDate).at('roa')).toMatchObject({ status: 'UNAVAILABLE',
            missing: [{ role: 'opening', end: '2024-12-31', reason: 'PERIOD_UNCONFIRMED' }] });
        const negativeEquity = facts.map((fact) => fact.id === 'ORDINARY_EQUITY-2024' ? { ...fact, value: '-50' } : fact);
        expect(evaluateFixture(negativeEquity).at('roe')).toMatchObject({ status: 'INVALID', issues: ['NONPOSITIVE_EQUITY'] });
    });

    it('annualizes compatible non-calendar revenue endpoints and discloses intervening gaps', () => {
        const first = annualFact('REVENUE', 2023, '100', { statementBasis: 'STANDALONE',
            periodStart: '2022-10-01', periodEnd: '2023-09-30' });
        const last = annualFact('REVENUE', 2025, '121', { statementBasis: 'STANDALONE',
            periodStart: '2024-10-01', periodEnd: '2025-09-30' });
        const result = evaluateFixture([first, last], 3, 'STANDALONE');
        expect(result.revenueCagr).toMatchObject({ status: 'CALCULATED', value: '10',
            warnings: ['INTERVENING_YEARS_MISSING', 'UNVERIFIED_INPUT'] });
        expect(result.at('revenue_growth')).toMatchObject({ status: 'UNAVAILABLE',
            missing: [{ role: 'previous', fiscalYear: 2024, reason: 'NO_RECORD' }] });
        expect(evaluateFixture([first, { ...last, currency: 'USD' }], 3, 'STANDALONE').revenueCagr)
            .toMatchObject({ status: 'INVALID', issues: ['INCOMPATIBLE_INPUTS'] });
        expect(evaluateFixture([first, { ...last, periodStart: '2025-01-01' }], 3, 'STANDALONE').revenueCagr)
            .toMatchObject({ status: 'UNAVAILABLE', missing: [{ role: 'end', reason: 'PERIOD_UNCONFIRMED' }] });
        expect(evaluateFixture([first, last], 3).revenueCagr).toMatchObject({ status: 'UNAVAILABLE' });
    });
});
