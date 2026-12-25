import type { AnalysisSnapshot } from '@prisma/client';
import { repositoryClient } from '@app-core/repository';
import { historicalSnapshotPayload, type HistoricalSnapshotPayload } from './analysis.schema';

/** The fingerprint identifies the complete request and the immutable input catalog. */
export type NewAnalysisSnapshot = Pick<AnalysisSnapshot, 'companyId' | 'analysisType' | 'fingerprint' |
    'inputFingerprint' | 'engineVersion' | 'reportingBasis'> & HistoricalSnapshotPayload;

/** The presence of a row marks completion, including evaluations with data gaps. */
export type CompletedSnapshot = NewAnalysisSnapshot & Pick<AnalysisSnapshot, 'id' | 'createdAt'>;

/** Find a completed evaluation by fingerprint. Absence returns null and storage errors propagate. */
export async function findCompleted(fingerprint: string): Promise<CompletedSnapshot | null> {
    const snapshot = await repositoryClient.analysisSnapshot.findUnique({ where: { fingerprint } });
    return snapshot ? readSnapshot(snapshot) : null;
}

/** Insert a complete evaluation and return the unique row shared by concurrent callers. */
export async function saveCompleted(snapshot: NewAnalysisSnapshot): Promise<CompletedSnapshot> {
    await repositoryClient.analysisSnapshot.createMany({ data: [snapshot], skipDuplicates: true });
    const stored = await repositoryClient.analysisSnapshot.findUniqueOrThrow({ where: { fingerprint: snapshot.fingerprint } });
    return readSnapshot(stored);
}

/** Parse the persisted payload before it reaches the response or a calculation caller. */
function readSnapshot({ inputReferences, result, ...metadata }: AnalysisSnapshot): CompletedSnapshot {
    return { ...metadata, ...historicalSnapshotPayload.parse({ inputReferences, result }) };
}
