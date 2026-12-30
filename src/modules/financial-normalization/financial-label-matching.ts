import type { FinancialMetricCode, FinancialUnitKind } from '@prisma/client';
import { financialDictionary, historicalAliases, metricCandidates, normalizeLineItem, printedFinancialLabel } from './financial-dictionary';
import type { FinancialSelection } from './financial-metric.schema';
import { readFinancialUnit } from './financial-units';

type Statement = Exclude<FinancialSelection['statement'], 'all'>;
type LabelField = 'label' | 'lineItem' | 'source.row' | 'source.rowText';
type LabelMatch = { field: LabelField; label: string; candidates: ReadonlySet<FinancialMetricCode> };

export const financialMappingVersion = 1;
export const mappingStatuses = ['matched', 'ambiguous', 'unmatched', 'out_of_scope'] as const;
type MappingStatus = typeof mappingStatuses[number];
type Decision = { status: MappingStatus; rule: string; candidateCodes: FinancialMetricCode[]; metricCodes?: FinancialMetricCode[] };

export type SectionEvidence = {
    heading: string;
    neighbors: { rowIndex: number; label: string }[];
};

const historicalInputs = new Set<FinancialMetricCode>([
    'REVENUE', 'NET_INCOME', 'BASIC_EPS', 'DILUTED_EPS', 'WEIGHTED_AVG_BASIC_SHARES', 'WEIGHTED_AVG_DILUTED_SHARES',
    'GROSS_PROFIT', 'COST_OF_SALES', 'OPERATING_PROFIT', 'PROFIT_ATTRIBUTABLE_TO_ORDINARY',
    'PROFIT_ATTRIBUTABLE_TO_OWNERS', 'ORDINARY_EQUITY', 'EQUITY_ATTRIBUTABLE_TO_OWNERS', 'TOTAL_EQUITY',
    'NON_CONTROLLING_INTERESTS', 'PREFERRED_EQUITY', 'TOTAL_ASSETS', 'TOTAL_LIABILITIES', 'OPERATING_CASH_FLOW',
    'CAPEX', 'PPE_PURCHASES', 'INTANGIBLE_PURCHASES', 'CURRENT_BORROWINGS', 'NONCURRENT_BORROWINGS',
    'CURRENT_LEASE_LIABILITIES', 'NONCURRENT_LEASE_LIABILITIES', 'CASH_AND_EQUIVALENTS', 'RESTRICTED_CASH',
    'CURRENT_ASSETS', 'CURRENT_LIABILITIES', 'EBIT', 'INTEREST_EXPENSE', 'FINANCE_COSTS',
    'INVENTORIES', 'TRADE_RECEIVABLES', 'TRADE_PAYABLES', 'OTHER_OPERATING_CURRENT_ASSETS', 'OTHER_OPERATING_CURRENT_LIABILITIES'
]);
const lenderSectors = new Set(['banks', 'banking', 'commercial_banks', 'commercial_banking', 'deposit_money_banks']);
const debtByMaturity: Record<'borrowings' | 'lease_liabilities', FinancialMetricCode[]> = {
    borrowings: ['CURRENT_BORROWINGS', 'NONCURRENT_BORROWINGS'],
    lease_liabilities: ['CURRENT_LEASE_LIABILITIES', 'NONCURRENT_LEASE_LIABILITIES']
};
const operatingBalanceComponents = new Map<string, FinancialMetricCode>([
    ['prepayments', 'OTHER_OPERATING_CURRENT_ASSETS'], ['other_current_assets', 'OTHER_OPERATING_CURRENT_ASSETS'],
    ['accruals', 'OTHER_OPERATING_CURRENT_LIABILITIES'], ['customer_advances', 'OTHER_OPERATING_CURRENT_LIABILITIES'],
    ['other_current_liabilities', 'OTHER_OPERATING_CURRENT_LIABILITIES']
]);

/** Read optional provider fields without converting the archived observation. */
export function financialRowObject(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Collect exact dictionary candidates with the field that supplied each label. */
export function readLabelMatches(row: Record<string, unknown>, historical = false): LabelMatch[] {
    const source = financialRowObject(row.source);
    const fields: [LabelField, unknown][] = [
        ['label', row.label], ['lineItem', row.lineItem], ['source.row', source?.row], ['source.rowText', source?.rowText]
    ];
    const matches: LabelMatch[] = [];
    for (const [field, value] of fields) {
        if (typeof value !== 'string') continue;
        const label = printedFinancialLabel(value);
        if (label.length > 500) continue;
        const custom = historical ? historicalAliases.get(normalizeLineItem(label)) : undefined;
        const standard = metricCandidates(label);
        const candidates = custom && standard ? new Set([...standard, ...custom]) : standard ?? custom;
        if (candidates) matches.push({ field, label, candidates });
    }
    return matches;
}

/** Keep concepts supported by each recognized label. */
export function sharedCandidates(matches: Pick<LabelMatch, 'candidates'>[]): FinancialMetricCode[] {
    const [first, ...others] = matches;
    return first ? [...first.candidates].filter((code) => others.every(({ candidates }) => candidates.has(code))) : [];
}

/** Match the statement allowed by the dictionary for this line. */
export function acceptsStatement(code: FinancialMetricCode, statement: Statement) {
    return financialDictionary[code].statements.includes(statement);
}

/** Match only the unit dimension during naming. */
export function acceptsUnitKind(code: FinancialMetricCode, kind: FinancialUnitKind) {
    return financialDictionary[code].unitKind === kind;
}

/** Decide the accounting identity of an archived row and record the evidence used for the decision. */
export function matchHistoricalLabel(row: Record<string, unknown>, sector: string | null, section?: SectionEvidence) {
    const labels = readLabelMatches(row, true);
    const unit = typeof row.unit === 'string'
        ? readFinancialUnit(row.unit, typeof row.currency === 'string' ? row.currency.trim().toUpperCase() : null) : null;
    const statement = row.statement === 'income' || row.statement === 'balance' || row.statement === 'cashflow'
        ? row.statement : null;
    const lender = sector !== null && lenderSectors.has(normalizeLineItem(sector));
    const decision = decide(row, labels, statement, unit?.kind ?? null, lender, section);
    return {
        ...decision,
        evidence: { statement, unitKind: unit?.kind ?? null, sector, section,
            labels: labels.map(({ field, label, candidates }) => ({ field, label, candidateCodes: [...candidates] })) }
    };
}

/** Apply exact accounting rules before deciding whether a recognized concept is required. */
function decide(row: Record<string, unknown>, labels: LabelMatch[], statement: Statement | null,
    unitKind: FinancialUnitKind | null, lender: boolean, section?: SectionEvidence): Decision {
    const candidates = [...new Set(labels.flatMap(({ candidates }) => [...candidates]))];
    const source = financialRowObject(row.source);
    const printed = [row.label, source?.row, source?.rowText].filter((label): label is string =>
        typeof label === 'string' && label.length <= 500).map((label) => normalizeLineItem(printedFinancialLabel(label)));
    const providerKey = typeof row.lineItem === 'string' ? normalizeLineItem(row.lineItem) : '';
    const observedLabels = [...printed, providerKey];
    const mixedTradeOptions = {
        trade_and_other_receivables: 'TRADE_RECEIVABLES',
        trade_and_other_payables: 'TRADE_PAYABLES'
    } as const;
    const mixed = observedLabels.find((label) => Object.prototype.hasOwnProperty.call(mixedTradeOptions, label)) as
        keyof typeof mixedTradeOptions | undefined;
    if (mixed) {
        return statement === 'cashflow' ? { status: 'out_of_scope', rule: 'TRADE_BALANCE_CASH_FLOW_LINE', candidateCodes: [] }
            : { status: 'ambiguous', rule: 'MIXED_TRADE_BALANCE', candidateCodes: [mixedTradeOptions[mixed]] };
    }
    if (statement === 'balance' && !candidates.length) {
        const operatingComponents = [...new Set(observedLabels.flatMap((label) => operatingBalanceComponents.get(label) ?? []))];
        if (operatingComponents.length) {
            return { status: 'ambiguous', rule: 'OPERATING_BALANCE_BREAKDOWN_REQUIRED', candidateCodes: operatingComponents };
        }
    }

    let choices = sharedCandidates(labels);
    let rule = 'DICTIONARY_ALIAS';
    const isCombinedEps = printed.includes('basic_and_diluted_naira') &&
        candidates.length > 0 && candidates.every((code) => code === 'BASIC_EPS' || code === 'DILUTED_EPS');
    const isBankGrossEarnings = lender && providerKey === 'revenue' &&
        printed.includes('gross_earnings') &&
        labels.filter(({ field }) => field !== 'lineItem').every(({ candidates }) => candidates.has('GROSS_EARNINGS'));
    const family = observedLabels.find((label) => Object.prototype.hasOwnProperty.call(debtByMaturity, label)) as
        keyof typeof debtByMaturity | undefined;
    if (isCombinedEps) {
        choices = ['BASIC_EPS', 'DILUTED_EPS'];
        rule = 'EXPLICIT_COMBINED_EPS';
    } else if (isBankGrossEarnings) {
        choices = ['GROSS_EARNINGS'];
        rule = 'BANK_GROSS_EARNINGS';
    } else if (family && candidates.every((code) => debtByMaturity[family].includes(code)) &&
        (section || !labels.some(({ field }) => field !== 'lineItem'))) {
        return matchDebt(debtByMaturity[family], candidates, statement, unitKind, section);
    } else if (observedLabels.some((label) => label === 'earnings_per_share' || label === 'eps') &&
        candidates.every((code) => code === 'BASIC_EPS' || code === 'DILUTED_EPS') &&
        !labels.some(({ field }) => field !== 'lineItem')) {
        return { status: 'ambiguous', rule: 'EPS_BASIS_REQUIRED', candidateCodes: ['BASIC_EPS', 'DILUTED_EPS'] };
    }

    if (!choices.length) {
        return candidates.length ? { status: 'ambiguous', rule: 'CONFLICTING_LABELS', candidateCodes: candidates }
            : { status: 'unmatched', rule: 'NO_DICTIONARY_ALIAS', candidateCodes: [] };
    }
    const statementChoices = statement ? choices.filter((code) => acceptsStatement(code, statement)) : [];
    if (!statementChoices.length) {
        return { status: 'ambiguous', rule: statement ? 'STATEMENT_CONFLICT' : 'STATEMENT_REQUIRED', candidateCodes: choices };
    }
    const eligible = unitKind ? statementChoices.filter((code) => acceptsUnitKind(code, unitKind)) : statementChoices;
    if (!eligible.length) return { status: 'ambiguous', rule: 'UNIT_CONFLICT', candidateCodes: statementChoices };
    if (eligible.every((code) => !historicalInputs.has(code))) {
        return { status: 'out_of_scope', rule: rule === 'DICTIONARY_ALIAS' ? 'CONCEPT_OUTSIDE_HISTORICAL_INPUTS' : rule,
            candidateCodes: eligible };
    }
    if (lender && eligible.some((code) => code === 'REVENUE' || code === 'INTEREST_EXPENSE')) {
        return { status: 'ambiguous', rule: 'LENDER_INCOME_CONTEXT_REQUIRED', candidateCodes: eligible };
    }
    if (!unitKind) return { status: 'ambiguous', rule: 'UNIT_REQUIRED', candidateCodes: eligible };
    if (eligible.length > 1 && !isCombinedEps) return { status: 'ambiguous', rule: 'MULTIPLE_CANDIDATES', candidateCodes: eligible };
    if (rule === 'DICTIONARY_ALIAS' && labels.some(({ label }) => historicalAliases.has(normalizeLineItem(label)))) {
        rule = 'HISTORICAL_DICTIONARY_ALIAS';
    }
    return { status: 'matched', rule, candidateCodes: eligible, metricCodes: eligible };
}

/** Use an explicit liability section for generic debt and check for contradicting labels in the same section. */
function matchDebt(family: FinancialMetricCode[], candidates: FinancialMetricCode[], statement: Statement | null,
    unitKind: FinancialUnitKind | null, section?: SectionEvidence): Decision {
    if (statement !== 'balance') {
        return { status: 'ambiguous', rule: statement ? 'STATEMENT_CONFLICT' : 'STATEMENT_REQUIRED', candidateCodes: family };
    }
    const heading = normalizeLineItem(section?.heading ?? '');
    const code = heading === 'current_liabilities' ? family[0] : heading === 'noncurrent_liabilities' ||
        heading === 'non_current_liabilities' ? family[1] : null;
    if (!code) return { status: 'ambiguous', rule: 'DEBT_MATURITY_HEADING_REQUIRED', candidateCodes: family };
    const conflictingNeighbor = section?.neighbors.some(({ label }) => {
        const matches = metricCandidates(label);
        return matches && family.some((candidate) => candidate !== code && matches.has(candidate) && !matches.has(code));
    });
    if (conflictingNeighbor || (candidates.length > 0 && !candidates.includes(code))) {
        return { status: 'ambiguous', rule: 'DEBT_SECTION_CONFLICT', candidateCodes: family };
    }
    if (unitKind !== 'CURRENCY') {
        return { status: 'ambiguous', rule: unitKind ? 'UNIT_CONFLICT' : 'UNIT_REQUIRED', candidateCodes: [code] };
    }
    return { status: 'matched', rule: 'EXPLICIT_DEBT_SECTION', candidateCodes: [code], metricCodes: [code] };
}
