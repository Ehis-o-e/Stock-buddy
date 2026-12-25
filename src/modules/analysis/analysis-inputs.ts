import { isFullFiscalYear, previousFinancialDate } from '../financials/financial-period';
import type { HistoricalConcept, HistoricalFact, HistoryRead } from '../financials/financial.schema';
import type { AnalysisOptions, FiscalWindow, GapReason, HistoricalCoverage, MissingInput } from './analysis.schema';

type ObservationDate = Pick<MissingInput, 'fiscalYear' | 'start' | 'end'>;

/** A slot records the selected fact or the evidence and reason that prevented selection. */
export type OperandSlot = ObservationDate & { code: HistoricalConcept; candidates: HistoricalFact[] } & (
    { fact: HistoricalFact; reason: null } | { fact: null; reason: GapReason }
);

type GrowthOperands = { revenue: OperandSlot; netIncome: OperandSlot; basicEps: OperandSlot; dilutedEps: OperandSlot };
type AnnualOperands = GrowthOperands & {
    grossProfit: OperandSlot; operatingEbit: OperandSlot; ebitda: OperandSlot;
    ebitdaComponents: { depreciation: OperandSlot; amortisation: OperandSlot } | null;
    ordinaryEarnings: OperandSlot; openingAssets: OperandSlot; closingAssets: OperandSlot;
    openingEquity: OperandSlot; closingEquity: OperandSlot;
};

/** The selected operands are independent of arithmetic and retain the comparison year outside display coverage. */
export type HistoricalInputs = {
    coverage: HistoricalCoverage;
    years: Array<{ period: FiscalWindow; operands: AnnualOperands }>;
    preceding: GrowthOperands;
    inputReferences: HistoricalFact[];
};

/** Resolve one set of annual windows and freeze only the facts considered for requested formulas. */
export function selectInputs(companyId: string, options: AnalysisOptions, history: HistoryRead): HistoricalInputs {
    const facts = history.facts.filter((fact) => fact.companyId === companyId && fact.statementBasis === options.basis);
    const firstYear = history.anchorYear === null ? null : Math.max(1, history.anchorYear - options.years + 1);
    const periods = firstYear === null || history.anchorYear === null ? []
        : Array.from({ length: history.anchorYear - firstYear + 1 }, (_, index) => fiscalWindow(firstYear + index, facts));
    const comparisonPeriod = firstYear !== null && firstYear > 1 ? fiscalWindow(firstYear - 1, facts) : null;
    const referenced = new Map<string, HistoricalFact>();

    /** Select a dated observation independently of the other formulas in the same fiscal year. */
    function slot(code: HistoricalConcept, period: FiscalWindow | null, stockDate?: ObservationDate): OperandSlot {
        const dates = stockDate ?? { fiscalYear: period?.fiscalYear ?? null, start: period?.start ?? null,
            end: period?.end ?? null };
        const selected = selectObservation(facts, code, dates, period, history.truncated, stockDate !== undefined);
        for (const candidate of selected.candidates) referenced.set(candidate.id, candidate);
        return selected;
    }

    /** Growth may need the year immediately before the requested display range. */
    function growthOperands(period: FiscalWindow | null): GrowthOperands {
        return { revenue: slot('REVENUE', period), netIncome: slot('TOTAL_NET_INCOME', period),
            basicEps: slot('BASIC_EPS', period), dilutedEps: slot('DILUTED_EPS', period) };
    }

    const years = periods.map((period) => {
        const closing = { fiscalYear: period.fiscalYear, start: null, end: period.end };
        const opening = { fiscalYear: period.fiscalYear > 1 ? period.fiscalYear - 1 : null, start: null,
            end: period.start ? previousFinancialDate(period.start) : null };
        const ebitda = slot('EBITDA', period);
        return { period, operands: {
            ...growthOperands(period), grossProfit: slot('GROSS_PROFIT', period), operatingEbit: slot('OPERATING_EBIT', period),
            ebitda, ebitdaComponents: ebitda.fact ? null : {
                depreciation: slot('DEPRECIATION_IN_EBIT', period), amortisation: slot('AMORTISATION_IN_EBIT', period)
            },
            ordinaryEarnings: slot('ORDINARY_NET_INCOME', period),
            openingAssets: slot('TOTAL_ASSETS', period, opening), closingAssets: slot('TOTAL_ASSETS', period, closing),
            openingEquity: slot('ORDINARY_EQUITY', period, opening), closingEquity: slot('ORDINARY_EQUITY', period, closing)
        } };
    });
    const preceding = growthOperands(comparisonPeriod);
    return {
        coverage: { anchorYear: history.anchorYear, anchorStatus: history.anchorStatus, truncated: history.truncated,
            periods, comparisonPeriod },
        years, preceding, inputReferences: [...referenced.values()].sort(compareIds)
    };
}

/** A label can identify a year. Only an unambiguous, complete flow can establish its dates. */
function fiscalWindow(fiscalYear: number, facts: HistoricalFact[]): FiscalWindow {
    const observations = facts.filter((fact) => fact.fiscalYear === fiscalYear);
    const dated = observations.filter((fact) => fact.flowType === 'FLOW' && passesChecks(fact) &&
        isFullFiscalYear(fact.periodStart, fact.periodEnd));
    const first = dated[0];
    if (first && dated.every((fact) => fact.periodStart === first.periodStart && fact.periodEnd === first.periodEnd)) {
        return { fiscalYear, start: first.periodStart, end: first.periodEnd, status: 'CONFIRMED' };
    }
    return { fiscalYear, start: null, end: null, status: first ? 'AMBIGUOUS' : observations.length ? 'LABEL_ONLY' : 'MISSING' };
}

/** Apply each eligibility check before resolving equivalent or competing amounts. */
function selectObservation(facts: HistoricalFact[], code: HistoricalConcept, dates: ObservationDate,
    period: FiscalWindow | null, truncated: boolean, stock: boolean): OperandSlot {
    const requirement = { code, ...dates };
    if (truncated) return { ...requirement, fact: null, candidates: [], reason: 'INCOMPLETE_COVERAGE' };
    const candidates = facts.filter((fact) => fact.fiscalYear === dates.fiscalYear &&
        (fact.definition === code || (!fact.definition && looksLikeConcept(fact.metricCode, code)))).sort(compareIds);
    if (!candidates.length) return { ...requirement, fact: null, candidates, reason: 'NO_RECORD' };
    if (period?.status === 'AMBIGUOUS') {
        return { ...requirement, fact: null, candidates, reason: 'INCOMPATIBLE_CANDIDATES' };
    }
    const dated = candidates.filter((fact) => dates.end && fact.periodEnd === dates.end && (stock
        ? fact.flowType === 'STOCK' && fact.statementType === 'BALANCE'
        : fact.flowType === 'FLOW' && fact.statementType === 'INCOME' && fact.periodStart === dates.start));
    if (!dated.length) return { ...requirement, fact: null, candidates, reason: 'PERIOD_UNCONFIRMED' };
    const defined = dated.filter((fact) => fact.definition === code);
    if (!defined.length) return { ...requirement, fact: null, candidates: dated, reason: 'UNKNOWN_ACCOUNTING_DEFINITION' };
    const perShare = code === 'BASIC_EPS' || code === 'DILUTED_EPS';
    const qualifiedUnits = defined.filter((fact) => fact.currency !== null && /^[A-Z]{3}$/.test(fact.currency) && (perShare
        ? fact.unit === 'CURRENCY_PER_SHARE' && fact.shareBasis : fact.unit === 'CURRENCY'));
    if (!qualifiedUnits.length) return { ...requirement, fact: null, candidates: defined, reason: 'UNIT_UNCONFIRMED' };
    const usable = qualifiedUnits.filter(passesChecks);
    if (!usable.length) return { ...requirement, fact: null, candidates: qualifiedUnits, reason: 'CHECK_FAILED' };
    const first = usable[0];
    if (usable.some((fact) => fact.currency !== first.currency || fact.shareBasis !== first.shareBasis)) {
        return { ...requirement, fact: null, candidates: usable, reason: 'INCOMPATIBLE_CANDIDATES' };
    }
    if (usable.every((fact) => fact.value === first.value)) {
        const preferred = [...usable].sort((left, right) => evidenceRank(right) - evidenceRank(left))[0];
        return { ...requirement, fact: preferred, candidates: usable, reason: null };
    }
    const confirmed = usable.find((fact) => resolvesConflict(fact, usable));
    return confirmed ? { ...requirement, fact: confirmed, candidates: usable, reason: null }
        : { ...requirement, fact: null, candidates: usable, reason: 'UNRESOLVED_VERSION' };
}

/** Require each competing amount to appear in the correction's confirmed, acyclic lineage. */
function resolvesConflict(fact: HistoricalFact, candidates: HistoricalFact[]) {
    const byId = new Map(candidates.map((entry) => [entry.id, entry]));
    const lineage = new Set([fact.id]);
    let olderId = fact.confirmedSupersedesId;
    while (olderId) {
        if (lineage.has(olderId)) return false;
        const older = byId.get(olderId);
        if (!older) break;
        lineage.add(olderId);
        olderId = older.confirmedSupersedesId;
    }
    return candidates.every((entry) => entry.value === fact.value || lineage.has(entry.id));
}

/** The broad net-income code is diagnostic evidence when ownership cannot be established. */
function looksLikeConcept(metricCode: string, code: HistoricalConcept) {
    return metricCode === code || (metricCode === 'NET_INCOME' && ['TOTAL_NET_INCOME', 'ORDINARY_NET_INCOME'].includes(code));
}

/** Failed checks exclude a candidate even when it has otherwise complete dates. */
function passesChecks(fact: HistoricalFact) {
    return fact.providerCheckStatus !== 'FAIL' && fact.consistencyStatus !== 'DISCREPANCY';
}

/** Prefer independent verification and source metadata when identical observations have multiple references. */
function evidenceRank(fact: HistoricalFact) {
    return (fact.verificationStatus === 'VERIFIED' ? 4 : 0) + (fact.source.checksum ? 2 : 0) +
        (fact.source.documentId ? 1 : 0);
}

/** Use a stable ASCII identifier order for fingerprints and equal-evidence tie breaks. */
function compareIds(left: HistoricalFact, right: HistoricalFact) {
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
