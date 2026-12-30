import { createHash } from 'node:crypto';
import { throwAppError } from '@app-core/errors';
import type { Prisma, SourceDocument, SourceExtractionOrigin } from '@prisma/client';
import { repositoryClient, runRepositoryTransaction, type RepositoryTransaction } from '@app-core/repository';
import type { DocumentQuery, PassageDraft, SourceRecord } from './source.schema';

const publicFields = {
    id: true, companyId: true, provider: true, externalId: true, title: true, documentType: true,
    sourceUrl: true, publisher: true, publishedAt: true, reportingPeriod: true, revision: true,
    checksum: true, ingestionStatus: true, discoveredAt: true, retrievedAt: true
} satisfies Prisma.SourceDocumentSelect;

// Keep archived provider records addressable by ID without using them to satisfy active discovery.
const activeDocumentProviders = { provider: { not: 'INVESTO' } } satisfies Prisma.SourceDocumentWhereInput;

/** Read a deterministic active metadata page without selecting passage text. */
export const listDocuments = (companyId: string, { limit, offset }: DocumentQuery) =>
    repositoryClient.sourceDocument.findMany({
        where: { companyId, ...activeDocumentProviders }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset, take: limit + 1, select: publicFields
    });

/** Find all metadata versions matching the citations in one financial batch. */
export function findDocumentsByUrl(companyId: string, urls: string[]) {
    return repositoryClient.sourceDocument.findMany({
        where: { companyId, ...activeDocumentProviders, sourceUrl: { in: urls } }, select: { id: true, sourceUrl: true }
    });
}

// Read the public metadata for one version.
export const getDocument = (id: string) =>
    repositoryClient.sourceDocument.findUnique({ where: { id }, select: publicFields });

// Load a version for internal extraction.
export const getVersion = (id: string) => repositoryClient.sourceDocument.findUnique({ where: { id } });

// Retrieve passages by version and origin for trusted internal callers.
export const listPassages = (sourceDocumentId: string, extractionOrigin: SourceExtractionOrigin) =>
    repositoryClient.sourcePassage.findMany({
        where: { sourceDocumentId, extractionOrigin },
        orderBy: [{ pageNumber: 'asc' }, { id: 'asc' }]
    });

// Hash a fixed-order tuple without conflating null, delimiters, or optional fields.
function key(parts: unknown[]) {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// Locate bytes already registered for this metadata version, including a prior correction.
export function findChecksummedVersion(document: SourceDocument, checksum: string) {
    if (document.checksum === checksum) return Promise.resolve(document);
    return repositoryClient.sourceDocument.findFirst({
        where: {
            versionKey: { in: [document.metadataKey, key([document.metadataKey, checksum])] },
            checksum
        }
    });
}

// Bind the initial version to its first checksum, then preserve different bytes as siblings.
async function bindChecksum(client: RepositoryTransaction, document: SourceDocument, checksum: string, acceptRevision = true) {
    if (document.checksum === checksum) return document;
    const baseKey = document.metadataKey;
    await client.sourceDocument.updateMany({
        where: { versionKey: baseKey, checksum: null }, data: { checksum }
    });
    const base = await client.sourceDocument.findUniqueOrThrow({ where: { versionKey: baseKey } });
    if (base.checksum === checksum) return base;
    if (!acceptRevision) {
        return throwAppError('The PDF checksum differs from the selected version', 'CONFLICT');
    }

    const { id: _id, createdAt: _created, updatedAt: _updated, retrievedAt: _retrieved,
        discoveredAt: _discovered, ingestionStatus: _status, ...metadata } = base;
    const versionKey = key([baseKey, checksum]);
    return client.sourceDocument.upsert({
        where: { versionKey }, create: { ...metadata, checksum, versionKey }, update: { versionKey }
    });
}

// Save an entire validated discovery result atomically, with a unique key per metadata version.
export function saveDocuments(companyId: string, provider: string, records: SourceRecord[]) {
    const drafts = records.map(({ checksum, ...record }) => {
        const metadataKey = key([companyId, provider, record.externalId ?? null, record.sourceUrl, record.title,
            record.documentType, record.publisher, record.publishedAt ?? null, record.reportingPeriod ?? null,
            record.revision ?? null]);
        return { checksum, data: { ...record, companyId, provider, metadataKey, versionKey: metadataKey } };
    }).sort((a, b) => a.data.versionKey.localeCompare(b.data.versionKey));

    return runRepositoryTransaction(async (client) => {
        // Metadata-only discoveries can write the whole index in one round trip. Checksummed records bind versions below.
        if (drafts.length && drafts.every(({ checksum }) => !checksum)) {
            await client.sourceDocument.createMany({ data: drafts.map(({ data }) => data), skipDuplicates: true });
            const keys = drafts.map(({ data }) => data.versionKey);
            const stored = await client.sourceDocument.findMany({ where: { versionKey: { in: keys } } });
            const byKey = new Map(stored.map((document) => [document.versionKey, document]));
            return keys.map((versionKey) => {
                const document = byKey.get(versionKey);
                if (!document) throw new Error('Stored filing version is missing');
                return document;
            });
        }
        const documents = [];
        for (const { checksum, data } of drafts) {
            const document = await client.sourceDocument.upsert({
                where: { versionKey: data.versionKey }, create: { ...data, checksum }, update: { versionKey: data.versionKey }
            });
            documents.push(checksum ? await bindChecksum(client, document, checksum) : document);
        }
        return documents;
    });
}

// Save selected evidence and its document status together so a failed write can be retried.
export function savePassages(
    document: SourceDocument, checksum: string, passages: PassageDraft[], extractionOrigin: SourceExtractionOrigin,
    retrievedAt?: Date, acceptRevision = false
) {
    return runRepositoryTransaction(async (client) => {
        const version = await bindChecksum(client, document, checksum, acceptRevision);
        await client.sourcePassage.createMany({
            data: passages.map((passage) => ({
                ...passage, sourceDocumentId: version.id, extractionOrigin,
                dedupKey: key([extractionOrigin, passage.pageNumber, passage.content])
            })),
            skipDuplicates: true
        });
        if (!retrievedAt || version.ingestionStatus === 'EXTRACTED') return version;
        await client.sourceDocument.updateMany({
            where: { id: version.id, ingestionStatus: 'DISCOVERED' },
            data: { ingestionStatus: 'EXTRACTED', retrievedAt }
        });
        return client.sourceDocument.findUniqueOrThrow({ where: { id: version.id } });
    });
}
