import { describe, expect, it, vi } from 'vitest';
import type { CompletedSnapshot, NewAnalysisSnapshot } from '../../../src/modules/analysis/analysis.repository';
import { createAnalysisService } from '../../../src/modules/analysis/analysis.service';
import * as ratios from '../../../src/modules/analysis/financial-ratios';
import type { CompanyCatalogue } from '../../../src/modules/companies/company.service';
import type { HistoryRead } from '../../../src/modules/financials/financial.schema';
import { annualFact, fixtureCompanyId, fixtureHistory } from '../../fixtures/analysis-history';

const options = { years: 2, basis: 'CONSOLIDATED' } as const;

/** Run the analysis workflow with controlled financial history and a durable-in-test snapshot store. */
function harness(initial: HistoryRead) {
    const rows = new Map<string, CompletedSnapshot>();
    const readHistory = vi.fn(async () => initial);
    const snapshots = {
        findCompleted: vi.fn(async (fingerprint: string) => rows.get(fingerprint) ?? null),
        saveCompleted: vi.fn(async (input: NewAnalysisSnapshot) => {
            const stored = { ...input, id: `snapshot-${rows.size + 1}`, createdAt: new Date('2026-01-01T00:00:00Z') };
            rows.set(input.fingerprint, stored);
            return stored;
        })
    };
    const getProfile = vi.fn<CompanyCatalogue['getProfile']>(async () => ({ id: fixtureCompanyId, ticker: 'FXMAKER', exchange: 'NGX',
        name: 'Fictional Manufacturer', description: null, listingStatus: 'ACTIVE' as const, sourceUrl: null,
        source: null, lastSyncedAt: new Date('2026-01-01T00:00:00Z'), sector: { id: 'sector', name: 'Industrial' }, aliases: [] }));
    const service = createAnalysisService({ catalogue: { getProfile }, financials: { readHistory }, snapshots });
    return { snapshots, getProfile, readHistory, run: () => service.analyseHistoricalProfitability('FXMAKER', options) };
}

describe('historical analysis snapshots', () => {
    it('reuses an existing snapshot after candidate reordering and issuer display changes', async () => {
        const facts = [annualFact('REVENUE', 2024, '200'), annualFact('REVENUE', 2025, '300'),
            annualFact('REVENUE', 2025, '300', { id: 'equivalent-revenue' })];
        const { run, getProfile, readHistory, snapshots } = harness(fixtureHistory(facts));
        const calculate = vi.spyOn(ratios, 'calculateHistory');
        try {
            const first = await run();
            readHistory.mockResolvedValueOnce(fixtureHistory([...facts].reverse()));
            getProfile.mockResolvedValueOnce({ ...first.company, name: 'Updated Fictional Manufacturer' });
            const second = await run();

            expect(second.snapshot).toEqual(first.snapshot);
            expect(second.company.name).toBe('Updated Fictional Manufacturer');
            expect(second.results).toEqual(first.results);
            expect(readHistory).toHaveBeenCalledWith({ id: fixtureCompanyId, ticker: 'FXMAKER' }, options);
            expect(calculate).toHaveBeenCalledTimes(1);
            expect(snapshots.saveCompleted).toHaveBeenCalledTimes(1);
        } finally {
            calculate.mockRestore();
        }
    });

    it('versions newly associated evidence and preserves conflicts until supersession is confirmed', async () => {
        const prior = annualFact('REVENUE', 2024, '100');
        const current = annualFact('REVENUE', 2025, '125');
        const { run, readHistory, snapshots } = harness(fixtureHistory([prior, current]));
        const original = await run();
        const withSource = { ...current, source: { ...current.source, documentId: 'document-v1', checksum: 'checksum-v1' } };
        readHistory.mockResolvedValueOnce(fixtureHistory([prior, withSource]));
        const sourced = await run();
        expect(sourced.snapshot.inputFingerprint).not.toBe(original.snapshot.inputFingerprint);
        expect(original.inputReferences.find(({ id }) => id === current.id)?.source.documentId).toBeNull();

        const revised = annualFact('REVENUE', 2025, '150', { id: 'revision', restatesId: current.id });
        readHistory.mockResolvedValueOnce(fixtureHistory([prior, withSource, revised]));
        const conflict = await run();
        const revenueGrowth = (response: typeof original) => response.results.find(({ calculationId, period }) =>
            calculationId === 'revenue_growth' && period.fiscalYear === 2025);
        expect(revenueGrowth(conflict)).toMatchObject({ status: 'UNAVAILABLE', missing: [{ reason: 'UNRESOLVED_VERSION',
            candidateIds: [current.id, revised.id] }] });

        readHistory.mockResolvedValueOnce(fixtureHistory([prior, withSource, { ...revised, confirmedSupersedesId: current.id }]));
        const corrected = await run();
        expect(corrected.snapshot.id).not.toBe(conflict.snapshot.id);
        expect(revenueGrowth(corrected)).toMatchObject({ status: 'CALCULATED', value: '50' });
        expect(revenueGrowth(original)).toMatchObject({ status: 'CALCULATED', value: '25' });
        expect(snapshots.saveCompleted).toHaveBeenCalledTimes(4);
    });

    it('persists a stable incomplete result and propagates a failed read without storing an evaluation', async () => {
        const undated = annualFact('REVENUE', 2025, '100', { periodStart: null, periodEnd: null });
        const { run, readHistory, snapshots } = harness(fixtureHistory([undated], { anchorStatus: 'LABEL_ONLY' }));
        const partial = await run();
        expect(partial.coverage.periods).toMatchObject([{ status: 'MISSING' }, { status: 'LABEL_ONLY', start: null, end: null }]);
        expect(partial.limitations).toContain('FISCAL_DATES_UNCONFIRMED');
        expect((await run()).snapshot.id).toBe(partial.snapshot.id);
        readHistory.mockRejectedValueOnce(new Error('Database unavailable'));
        await expect(run()).rejects.toThrow('Database unavailable');
        expect(snapshots.saveCompleted).toHaveBeenCalledTimes(1);
    });

    it('reports an incomplete read before resolving any financial observations', async () => {
        const { run } = harness(fixtureHistory([annualFact('REVENUE', 2024, '100'), annualFact('REVENUE', 2025, '150')], {
            truncated: true
        }));
        const result = await run();
        expect(result.limitations).toContain('INCOMPLETE_COVERAGE');
        expect(result.results.find(({ calculationId, period }) => calculationId === 'revenue_growth' && period.fiscalYear === 2025))
            .toMatchObject({ status: 'UNAVAILABLE', missing: [{ reason: 'INCOMPLETE_COVERAGE' }, { reason: 'INCOMPLETE_COVERAGE' }] });
    });
});
