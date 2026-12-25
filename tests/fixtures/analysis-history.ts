import type { HistoricalConcept, HistoricalFact, HistoryRead } from '../../src/modules/financials/financial.schema';

export const fixtureCompanyId = 'fictional-manufacturer';

/** Create a fictional annual observation with defined dates, units, and source provenance. */
export function annualFact(code: HistoricalConcept, year: number, value: string,
    overrides: Partial<HistoricalFact> = {}): HistoricalFact {
    const stock = code === 'TOTAL_ASSETS' || code === 'ORDINARY_EQUITY';
    const perShare = code === 'BASIC_EPS' || code === 'DILUTED_EPS';
    return {
        id: `${code}-${year}`, companyId: fixtureCompanyId, metricCode: code, definition: code,
        value, reportedValue: value, reportedUnit: perShare ? 'NGN per share' : 'NGN', currency: 'NGN',
        unit: perShare ? 'CURRENCY_PER_SHARE' : 'CURRENCY', fiscalYear: year, periodLabel: `FY${year}`,
        periodStart: stock ? null : `${year}-01-01`, periodEnd: `${year}-12-31`, statementType: stock ? 'BALANCE' : 'INCOME',
        statementBasis: 'CONSOLIDATED', periodBasis: 'STANDALONE', flowType: stock ? 'STOCK' : 'FLOW',
        scopeEvidence: 'SOURCE_CONFIRMED',
        shareBasis: perShare ? 'Fictional ordinary shares on a comparable split basis' : null,
        verificationStatus: 'UNVERIFIED', extractionOrigin: 'PROVIDER_SUPPLIED', providerCheckStatus: 'OK',
        consistencyStatus: 'PASSED', restatesId: null, confirmedSupersedesId: null,
        source: { documentId: null, checksum: null, revision: null, originalUrl: null, providerUrl: null,
            provider: 'TICKERNG', page: null, linkage: 'NONE' },
        ...overrides
    };
}

/** Describe the bounded fixture window as the Financials interface would return it. */
export function fixtureHistory(facts: HistoricalFact[], overrides: Partial<HistoryRead> = {}): HistoryRead {
    return { anchorYear: 2025, anchorStatus: 'CONFIRMED', truncated: false, facts, ...overrides };
}
