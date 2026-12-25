import { createHash } from 'node:crypto';
import { Prisma, type FinancialMetricCode } from '@prisma/client';
import { tickerSchema } from '../companies/company.schema';
import { dictionaryVersion, financialDictionary, metricCandidates, normalizeLineItem } from './financial-dictionary';
import { fitsFinancialDecimal, readFinancialUnit, scaleAmount } from './financial-units';
import { tickerngFinancialLine, type FinancialMetricDraft, type FinancialPeriodType,
    type FinancialQuery, type ProviderCheckStatus, type TickerngFinancialBatch, type TickerngFinancialLine } from './financial.schema';

// Legacy rows could omit the statement for these five uniquely placed metrics.
const legacyMetricCodes = new Set<FinancialMetricCode>([
    'REVENUE', 'NET_INCOME', 'TOTAL_ASSETS', 'TOTAL_LIABILITIES', 'OPERATING_CASH_FLOW'
]);
const statementTypes = { income: 'INCOME', balance: 'BALANCE', cashflow: 'CASHFLOW' } as const;
export const tickerngRestatementNote = 'TickerNG marked this figure as restated';

// These opening phrases explicitly describe a negative result or net cash outflow.
const negativeAmountPhrases = [
    'Gross loss', 'Net loss', 'Loss before', 'Loss for', 'Loss attributable', 'Loss from',
    'Basic loss per', 'Diluted loss per', 'Dilute loss per',
    'Net cash used', 'Net cash use', 'Net cash flow used', 'Net cash flow use', 'Cash used in operations'
].map(normalizeLineItem);
const consolidatedTotalLabels = new Set([
    'Total group assets', 'Total consolidated assets', 'Total group liabilities', 'Total consolidated liabilities',
    'Total group equity', 'Total consolidated equity'
].map(normalizeLineItem));

type Rejection = 'MALFORMED_ROW' | 'UNKNOWN_PROVIDER_CHECK' | 'UNSUPPORTED_UNIT' | 'INVALID_AMOUNT' |
    'INCONSISTENT_AMOUNT' | 'PERIOD_UNCONFIRMED' | 'STATEMENT_MISMATCH' | 'SCOPE_UNCONFIRMED' |
    'STATEMENT_UNCONFIRMED' | 'SCOPE_MISMATCH' | 'LABEL_CONTEXT_MISMATCH' | 'AMBIGUOUS_MATCH' | 'VALUE_MISSING' |
    'SIGN_UNCONFIRMED';

/** Row positions are zero-based offsets within the provider batch. Labels and field names are bounded diagnostics. */
type FinancialImportIssue = {
    rowIndex: number;
    metricCode?: FinancialMetricCode;
    providerCheckLabel?: string;
    fieldNames?: string[];
} & ({ code: Rejection; withheld: true } | { code: 'PERIOD_DATES_MISSING' | 'CONFLICTING_VALUES'; withheld: false });

export type ProcessedFinancialBatch = {
    drafts: FinancialMetricDraft[];
    issues: FinancialImportIssue[];
    ignoredRows: number;
    unknownLabelRows: number;
    duplicateRows: number;
};

type RowResult = { draft: FinancialMetricDraft } | { code: Rejection; providerCheckLabel?: string } | { outsideQuery: true };
type Statement = keyof typeof statementTypes;
type LabelMatch = { label: string; candidates: ReadonlySet<FinancialMetricCode> };
type ResolvedMetric = {
    metricCode: FinancialMetricCode;
    reportedLabel: string;
    statement: Statement;
    unit: NonNullable<ReturnType<typeof readFinancialUnit>>;
};

/** Reject a batch whose envelope or explicit row symbols identify a different issuer. */
export function matchesBatchTicker(batch: TickerngFinancialBatch, ticker: string) {
    if (batch.symbol !== null && batch.symbol !== ticker) return false;
    return batch.rows.every((item) => {
        const symbol = rowObject(item)?.symbol;
        if (symbol === undefined) return true;
        const parsed = tickerSchema.safeParse(symbol);
        return !parsed.success || parsed.data === ticker;
    });
}

/** Prepare requested observations for storage. An invalid row neither erases peers nor invents substitute data. */
export function processFinancialBatch(companyId: string, query: FinancialQuery, batch: TickerngFinancialBatch): ProcessedFinancialBatch {
    const drafts: FinancialMetricDraft[] = [];
    const issues: FinancialImportIssue[] = [];
    const ingestionKeys = new Set<string>();
    const observations = new Map<string, string>();
    const conflicts = new Set<string>();
    let ignoredRows = 0;
    let unknownLabelRows = 0;
    let duplicateRows = 0;

    for (const [rowIndex, item] of batch.rows.entries()) {
        const row = rowObject(item);
        if (!row || typeof row.lineItem !== 'string' || !row.lineItem.trim() || row.lineItem.length > 500) {
            issues.push({ rowIndex, code: 'MALFORMED_ROW', withheld: true });
            continue;
        }
        const labels = readLabelMatches(row);
        if (!labels.length) {
            ignoredRows++;
            unknownLabelRows++;
            continue;
        }
        const parsed = tickerngFinancialLine.safeParse({ ...row, symbol: row.symbol ?? batch.symbol });
        if (!parsed.success) {
            issues.push({ rowIndex, code: 'MALFORMED_ROW', withheld: true });
            continue;
        }

        const result = normalizeLine(companyId, query, batch, parsed.data, labels);
        if ('outsideQuery' in result) {
            ignoredRows++;
            continue;
        }
        if ('code' in result) {
            const { candidates } = labels[0];
            const metricCode = candidates.size === 1 ? candidates.values().next().value : undefined;
            issues.push({ ...result, rowIndex, metricCode, withheld: true });
            continue;
        }

        const { draft } = result;
        const { metricCode } = draft;
        if (ingestionKeys.has(draft.ingestionKey)) {
            duplicateRows++;
            continue;
        }
        ingestionKeys.add(draft.ingestionKey);
        drafts.push(draft);
        if (!draft.periodEnd || (draft.flowType === 'FLOW' && !draft.periodStart)) {
            issues.push({ rowIndex, metricCode, code: 'PERIOD_DATES_MISSING', withheld: false, fieldNames: unmappedDateFields(row) });
        }
        const identity = observationKey(draft);
        const previous = observations.get(identity);
        if (previous === undefined) observations.set(identity, draft.value);
        else if (previous !== draft.value && !conflicts.has(identity)) {
            conflicts.add(identity);
            issues.push({ rowIndex, metricCode, code: 'CONFLICTING_VALUES', withheld: false });
        }
    }

    return { drafts, issues, ignoredRows, unknownLabelRows, duplicateRows };
}

/** Include exact printed labels when the provider's machine label is outside the dictionary. */
function readLabelMatches(row: Record<string, unknown>): LabelMatch[] {
    const source = rowObject(row.source);
    const matches: LabelMatch[] = [];
    for (const label of [row.label, row.lineItem, source?.row, source?.rowText]) {
        if (typeof label !== 'string' || label.length > 500) continue;
        const candidates = metricCandidates(label);
        if (candidates) matches.push({ label, candidates });
    }
    return matches;
}

/** Confirm one exact candidate using provider statement, reported unit, and recognized source labels. */
function resolveMetric(labels: LabelMatch[], line: TickerngFinancialLine,
    batchStatement: TickerngFinancialBatch['statement'], queryStatement: FinancialQuery['statement'])
    : ResolvedMetric | { code: Rejection } | { outsideQuery: true } {
    const envelope = batchStatement === 'all' ? null : batchStatement;
    if (line.statement && envelope && line.statement !== envelope) return { code: 'STATEMENT_MISMATCH' };
    const statement = line.statement ?? envelope;
    const [reported, ...otherLabels] = labels;
    const contextual = [...reported.candidates].filter((code) => otherLabels.every(({ candidates }) => candidates.has(code)));
    if (!contextual.length) return { code: 'LABEL_CONTEXT_MISMATCH' };

    const statementMatches = contextual.filter((code) => statement
        ? financialDictionary[code].statements.includes(statement) : legacyMetricCodes.has(code));
    if (!statementMatches.length) return { code: statement ? 'STATEMENT_MISMATCH' : 'STATEMENT_UNCONFIRMED' };
    const requested = statementMatches.filter((code) =>
        queryStatement === 'all' || (statement ? statement === queryStatement : financialDictionary[code].statements.includes(queryStatement)));
    if (!requested.length) return { outsideQuery: true };

    const unit = readFinancialUnit(line.unit, line.currency);
    const eligible = unit ? requested.filter((code) => financialDictionary[code].unitKind === unit.kind) : [];
    if (!unit || !eligible.length) return { code: 'UNSUPPORTED_UNIT' };
    if (eligible.length !== 1) return { code: 'AMBIGUOUS_MATCH' };

    const metricCode = eligible[0];
    return { metricCode, reportedLabel: reported.label, statement: statement ?? financialDictionary[metricCode].statements[0], unit };
}

/** Withhold rows with incomplete context and convert eligible exact matches to base units. */
function normalizeLine(companyId: string, query: FinancialQuery, batch: TickerngFinancialBatch,
    line: TickerngFinancialLine, labels: LabelMatch[]): RowResult {
    if (line.scope && batch.scope && line.scope !== batch.scope) return { code: 'SCOPE_MISMATCH' };
    const scope = line.scope ?? batch.scope;
    if (!scope) return { code: 'SCOPE_UNCONFIRMED' };
    if (scope !== query.scope) return { outsideQuery: true };
    const groupLabel = [line.lineItem, line.label, line.source?.row, line.source?.rowText].some((label) =>
        label && consolidatedTotalLabels.has(normalizeLineItem(label)));
    if (scope === 'company' && groupLabel) return { code: 'SCOPE_MISMATCH' };
    const statementBasis = scope === 'company' ? 'STANDALONE' : 'CONSOLIDATED';
    const periodLabel = line.period ?? (line.fiscalYear == null ? null : String(line.fiscalYear));
    if (!periodLabel) return { code: 'PERIOD_UNCONFIRMED' };
    const labeledYear = readFiscalYear(periodLabel);
    if (line.fiscalYear != null && labeledYear !== null && line.fiscalYear !== labeledYear) return { code: 'PERIOD_UNCONFIRMED' };
    const fiscalYear = line.fiscalYear ?? labeledYear;
    if (query.year !== undefined && fiscalYear === null) return { code: 'PERIOD_UNCONFIRMED' };
    if ((query.year !== undefined && query.year !== fiscalYear) || (query.period && query.period !== periodLabel)) {
        return { outsideQuery: true };
    }
    const periodStart = line.periodStart ?? null;
    const periodEnd = line.periodEnd ?? null;
    if (periodStart && periodEnd && periodStart > periodEnd) return { code: 'PERIOD_UNCONFIRMED' };

    const match = resolveMetric(labels, line, batch.statement, query.statement);
    if (!('metricCode' in match)) return match;
    const { metricCode, reportedLabel, statement, unit } = match;

    const checks = line.checks ?? null;
    const providerCheckStatus = readProviderCheck(checks);
    if (!providerCheckStatus) {
        const providerCheckLabel = checks && /^[A-Za-z0-9 _-]{1,64}$/.test(checks) ? checks : undefined;
        return { code: 'UNKNOWN_PROVIDER_CHECK', providerCheckLabel };
    }
    if (line.value == null) return { code: 'VALUE_MISSING' };
    const reported = new Prisma.Decimal(line.value);
    if (!fitsFinancialDecimal(reported)) return { code: 'INVALID_AMOUNT' };
    if (reported.gt(0) && [line.lineItem, line.label, line.source?.row, line.source?.rowText].some(isExplicitLossOrUse)) {
        return { code: 'SIGN_UNCONFIRMED' };
    }
    const value = scaleAmount(reported, unit.exponent);
    if (!fitsFinancialDecimal(value)) return { code: 'INVALID_AMOUNT' };
    if (line.naira != null && unit.currency !== null &&
        (unit.currency !== 'NGN' || !value.eq(new Prisma.Decimal(line.naira)))) {
        return { code: 'INCONSISTENT_AMOUNT' };
    }

    const providerRestated = checks === 'restated';
    const providerSourceUrl = safeFinancialSourceUrl(line.source?.url ?? line.source?.href ??
        line.source?.sourceUrl ?? line.sourceUrl ?? null);
    const periodType = line.periodType ?? inferPeriodType(periodLabel);
    const periodBasis = line.cumulative === true ? 'YEAR_TO_DATE' : line.cumulative === false ? 'STANDALONE' : 'UNKNOWN';
    const identity = {
        metricCode, value: value.toFixed(), reportedValue: reported.toFixed(), currency: unit.currency,
        reportedUnit: line.unit, fiscalYear, periodType, periodLabel, periodStart, periodEnd,
        statementType: statementTypes[statement], statementBasis, periodBasis, cumulative: line.cumulative ?? null,
        providerSourceUrl, sourcePageNumber: line.source?.page ?? null,
        sourceRow: line.source?.row ?? line.source?.rowText ?? null, providerCheckStatus
    } as const;
    const keyFields = { ...identity, ...(providerRestated && { providerRestated }) };
    const ingestionKey = ingestionIdentity(companyId, keyFields);
    const legacyIngestionKey = line.source?.row == null && line.source?.rowText != null
        ? ingestionIdentity(companyId, { ...keyFields, sourceRow: null }) : undefined;
    return { draft: {
        ...identity, unitKind: unit.kind, reportedLabel, dictionaryVersion,
        flowType: statement === 'balance' ? 'STOCK' : 'FLOW',
        verificationStatus: 'UNVERIFIED', extractionOrigin: 'PROVIDER_SUPPLIED',
        consistencyStatus: providerCheckStatus === 'FAIL' ? 'DISCREPANCY' : providerCheckStatus === 'OK' ? 'PASSED' : 'NOT_CHECKED',
        consistencyNote: providerRestated ? tickerngRestatementNote
            : providerCheckStatus === 'FAIL' ? 'TickerNG arithmetic check failed' : null,
        sourceDocumentId: null, reportedAt: line.reportedAt ?? null, ingestionKey, legacyIngestionKey
    } };
}

/** A positive amount under an explicit loss or net cash use needs corroboration of the source's sign convention. */
function isExplicitLossOrUse(label?: string | null) {
    if (!label) return false;
    const normalized = normalizeLineItem(label);
    return negativeAmountPhrases.some((phrase) => normalized === phrase || normalized.startsWith(phrase + '_'));
}

/** Identify an exact retry independently of a source document link added after the import. */
function ingestionIdentity(companyId: string, fields: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify([companyId, fields])).digest('hex');
}

/** Share the observation comparison between rows in a batch and previously stored candidates for this issuer. */
export function observationKey(row: Pick<FinancialMetricDraft, 'metricCode' | 'statementType' | 'statementBasis' |
    'periodType' | 'periodBasis' | 'periodLabel' | 'periodStart' | 'periodEnd' | 'fiscalYear' | 'currency'>) {
    const dated = row.periodEnd !== null && (row.statementType === 'BALANCE' || row.periodStart !== null);
    return JSON.stringify([row.metricCode, row.statementType, row.statementBasis, row.periodType, row.periodBasis,
        row.fiscalYear, row.currency, row.periodStart?.toISOString() ?? null, row.periodEnd?.toISOString() ?? null,
        dated ? null : row.periodLabel]);
}

/** Preserve unfamiliar status values for review and distinguish restatement from arithmetic verification. */
function readProviderCheck(checks: string | null): ProviderCheckStatus | null {
    switch (checks) {
        case 'ok': return 'OK';
        case 'fail': return 'FAIL';
        case 'unverified': case 'unchecked': case 'restated': case null: return 'UNVERIFIED';
        default: return null;
    }
}

/** Recognize explicit full-year or interim labels without inferring a fiscal period from a month alone. */
function inferPeriodType(period: string): FinancialPeriodType {
    const normalized = period.trim().toUpperCase().replace(/[\s_-]+/g, '');
    if (/^(?:FY)?\d{4}$/.test(normalized)) return 'FY';
    if (normalized.includes('H1') || normalized.includes('HALFYEAR')) return 'H1';
    const quarter = /Q[1-4]/.exec(normalized)?.[0];
    return quarter === 'Q1' || quarter === 'Q2' || quarter === 'Q3' || quarter === 'Q4' ? quarter : 'UNKNOWN';
}

/** Read an unambiguous fiscal year from the line label, rather than using a requested or filing year. */
function readFiscalYear(period: string) {
    const years = new Set(Array.from(period.matchAll(/(?<!\d)[1-9]\d{3}(?!\d)/g), (match) => Number(match[0])));
    return years.size === 1 ? Array.from(years)[0] : null;
}

/** Collect unfamiliar date-like keys without copying provider values into issue summaries. */
function unmappedDateFields(row: Record<string, unknown>) {
    return Object.keys(row).filter((name) => /^(?=.{1,64}$)[A-Za-z0-9_]+$/.test(name) &&
        /date|period|fiscal/i.test(name) && !Object.prototype.hasOwnProperty.call(tickerngFinancialLine.shape, name)).slice(0, 6);
}

/** Exclude arrays and primitives before reading optional provider keys. */
function rowObject(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Keep only HTTP links without embedded credentials for citation metadata. */
export function safeFinancialSourceUrl(value: string | null) {
    const url = value ? URL.parse(value) : null;
    return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? value : null;
}
