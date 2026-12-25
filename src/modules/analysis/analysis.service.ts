import { createHash } from 'node:crypto';
import type { CompanyCatalogue } from '../companies/company.service';
import type { createFinancialService } from '../financials/financial.service';
import { historicalFact } from '../financials/financial.schema';
import { selectInputs, type HistoricalInputs } from './analysis-inputs';
import type { AnalysisOptions, HistoricalSnapshotPayload } from './analysis.schema';
import type { findCompleted, saveCompleted } from './analysis.repository';
import { calculateHistory, formulaSetVersion } from './financial-ratios';

type AnalysisDependencies = {
    catalogue: Pick<CompanyCatalogue, 'getProfile'>;
    financials: Pick<ReturnType<typeof createFinancialService>, 'readHistory'>;
    snapshots: { findCompleted: typeof findCompleted; saveCompleted: typeof saveCompleted };
};

const analysisType = 'HISTORICAL_PROFITABILITY';
const engineVersion = '1';

/** Coordinate issuer lookup, the local financial history read, and immutable snapshot reuse. */
export function createAnalysisService({ catalogue, financials, snapshots }: AnalysisDependencies) {
    /** Resolve the ticker and return its evaluated annual history. Lookup and storage failures propagate. */
    async function analyseHistoricalProfitability(ticker: string, options: AnalysisOptions) {
        const company = await catalogue.getProfile(ticker);
        const history = await financials.readHistory({ id: company.id, ticker: company.ticker }, options);
        const inputs = selectInputs(company.id, options, history);
        const identity = fingerprintAnalysis(company.id, options, inputs);
        const completed = await snapshots.findCompleted(identity.fingerprint) ?? await snapshots.saveCompleted({
            ...identity, companyId: company.id, analysisType, engineVersion, reportingBasis: options.basis,
            inputReferences: inputs.inputReferences,
            result: { version: 1, coverage: inputs.coverage, ...calculateHistory(inputs, options.basis),
                limitations: historyLimitations(inputs.coverage) }
        });
        const { id, fingerprint, inputFingerprint, createdAt, inputReferences, result } = completed;
        return {
            company, request: options, coverage: result.coverage, results: result.results, revenueCagr: result.revenueCagr,
            inputReferences, limitations: result.limitations,
            snapshot: { id, fingerprint, inputFingerprint, analysisType, engineVersion, formulaSetVersion,
                createdAt: createdAt.toISOString() }
        };
    }

    return { analyseHistoricalProfitability };
}

export type AnalysisService = ReturnType<typeof createAnalysisService>;

/** Hash the chosen roles, material gaps and frozen facts in a stable sequence. */
function fingerprintAnalysis(companyId: string, options: AnalysisOptions, inputs: HistoricalInputs) {
    const { inputReferences, ...selection } = inputs;
    // Each fact's contents contribute once, even when its ID appears in multiple operand slots.
    const selectionIdentity = JSON.stringify(selection, (key: string, value: unknown) => {
        if (key === 'fact' && value) return (value as { id: string }).id;
        if (key === 'candidates') return (value as Array<{ id: string }>).map(({ id }) => id);
        return value;
    });
    const inputFingerprint = createHash('sha256')
        .update(JSON.stringify([selectionIdentity, inputReferences.map((fact) => historicalFact.parse(fact))])).digest('hex');
    const fingerprint = createHash('sha256').update(JSON.stringify([
        companyId, analysisType, options.years, options.basis, engineVersion, formulaSetVersion, inputFingerprint
    ])).digest('hex');
    return { inputFingerprint, fingerprint };
}

/** List request-wide coverage limits independently of each formula's outcome. */
function historyLimitations(coverage: HistoricalInputs['coverage']): HistoricalSnapshotPayload['result']['limitations'] {
    const limitations: HistoricalSnapshotPayload['result']['limitations'] = [];
    if (coverage.anchorYear === null) limitations.push('NO_ANNUAL_HISTORY');
    if (coverage.periods.some(({ status }) => status === 'LABEL_ONLY' || status === 'AMBIGUOUS')) {
        limitations.push('FISCAL_DATES_UNCONFIRMED');
    }
    if (coverage.truncated) limitations.push('INCOMPLETE_COVERAGE');
    return limitations;
}
