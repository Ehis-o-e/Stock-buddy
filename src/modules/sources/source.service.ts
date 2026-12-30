import { createHash } from 'node:crypto';
import { isAppError, throwAppError } from '@app-core/errors';
import { z } from 'zod';
import { withStoredProviderAttribution } from '../../shared/utils/response.utils';
import { findByTicker } from '../companies/company.repository';
import { findChecksummedVersion, findDocumentsByUrl, getDocument, getVersion, listDocuments, listPassages,
    saveDocuments, savePassages } from './source.repository';
import { checksumSchema, passageDraft, sourceRecord, tickerngFilings, type DocumentQuery, type PassageDraft } from './source.schema';

const ngxOrigin = 'https://doclib.ngxgroup.com';
const noFilingTtl = 5 * 60_000;

type StoredCompany = NonNullable<Awaited<ReturnType<typeof findByTicker>>>;
type CompanyReference = Pick<StoredCompany, 'id' | 'ticker'>;

/** Serve stored filing versions first and coalesce discovery for one issuer using the selected provider. */
export function createSourceService(lookup: (ticker: string) => Promise<unknown>) {
    const pending = new Map<string, Promise<void>>();
    const emptyUntil = new Map<string, number>();

    // List stored documents and discover filings only for a stored issuer.
    async function list(ticker: string, query: DocumentQuery) {
        const company = await requireStored(() => findByTicker(ticker), 'Company not found');
        let rows = await listDocuments(company.id, query);
        const hasLocal = rows.length > 0 || (query.offset > 0 &&
            (await listDocuments(company.id, { limit: 1, offset: 0 })).length > 0);
        if (!hasLocal && (emptyUntil.get(company.id) ?? 0) <= Date.now()) {
            await discover(company);
            rows = await listDocuments(company.id, query);
        }
        return {
            documents: rows.slice(0, query.limit),
            nextOffset: rows.length > query.limit && query.offset + query.limit <= 10_000
                ? query.offset + query.limit : null
        };
    }

    // Read a single version without internal evidence.
    async function get(id: string) {
        const document = await requireStored(() => getDocument(id), 'Document not found');
        return withStoredProviderAttribution(document, document.provider);
    }

    // Refresh is reserved for trusted operators, including when the provider confirmed an empty index.
    async function refresh(ticker: string) {
        await discover(await requireStored(() => findByTicker(ticker), 'Company not found'));
    }

    /** Resolve exact citation URLs to an unambiguous version, looking up filings once on a local miss. */
    async function resolveReferences(company: CompanyReference, urls: string[]) {
        const references = new Map<string, string | null>();
        if (!urls.length) return references;
        let documents = await findDocumentsByUrl(company.id, urls);
        if (!documents.length && (emptyUntil.get(company.id) ?? 0) <= Date.now() &&
            !(await listDocuments(company.id, { limit: 1, offset: 0 })).length) {
            try {
                await discover(company);
                documents = await findDocumentsByUrl(company.id, urls);
            } catch (error) {
                if (!isAppError(error) || !error.errorCode.startsWith('SOURCE_PROVIDER_')) throw error;
            }
        }
        for (const { id, sourceUrl } of documents) {
            references.set(sourceUrl, references.has(sourceUrl) ? null : id);
        }
        return references;
    }

    // Validate the whole response before storing any metadata.
    async function discover(company: CompanyReference) {
        const active = pending.get(company.id);
        if (active) return active;
        const work = (async () => {
            const records = readTickerngFilings(await lookup(company.ticker), company.ticker);
            if (records.length) {
                await saveDocuments(company.id, 'TICKERNG', records);
                emptyUntil.delete(company.id);
            } else {
                // Cache confirmed empty results briefly and cap the cache across issuers.
                if (emptyUntil.size >= 500) emptyUntil.clear();
                emptyUntil.set(company.id, Date.now() + noFilingTtl);
            }
        })().finally(() => pending.delete(company.id));
        pending.set(company.id, work);
        return work;
    }

    return { list, get, refresh, resolveReferences };
}

/** Convert a TickerNG batch to stored metadata after verifying its issuer and record count. */
function readTickerngFilings(payload: unknown, ticker: string) {
    const result = tickerngFilings.safeParse(payload);
    if (!result.success || result.data.symbol !== ticker) {
        return throwAppError('TickerNG returned invalid filing metadata', 'SOURCE_PROVIDER_INVALID_RESPONSE');
    }
    return result.data.filings.map((filing) => {
        const url = new URL(filing.sourceUrl);
        return {
            externalId: filing.id, title: filing.title, documentType: filing.kind, sourceUrl: filing.sourceUrl,
            publisher: url.origin === ngxOrigin ? 'Nigerian Exchange (NGX)' : url.hostname, publishedAt: filing.filedAt,
            reportingPeriod: filing.fiscalYear == null ? null : String(filing.fiscalYear), checksum: filing.sha256
        };
    });
}

// Register metadata that an operator has permission to retain and display.
export async function registerDocument(ticker: string, metadata: unknown, authorized: boolean) {
    if (authorized !== true) return throwAppError('Source metadata retention is restricted', 'FORBIDDEN');
    const parsed = sourceRecord.safeParse(metadata);
    if (!parsed.success) return throwAppError('Invalid source metadata', 'VALIDATION_ERROR');
    const company = await requireStored(() => findByTicker(ticker), 'Company not found');
    const [document] = await saveDocuments(company.id, 'OPERATOR_SUPPLIED', [parsed.data]);
    return document;
}

const maxPdfBytes = 10 * 1024 * 1024;
const maxPages = 500;
const maxPassages = 12;
const financialTerms = /revenue|profit|loss|cash flows?|financial position|total assets|total liabilities|equity/i;

// Process a single approved report from supplied bytes or the document's original NGX URL.
export async function processPdf(options: {
    id: string;
    permission: { process: boolean; retainExcerpts: boolean };
    pdf?: Uint8Array;
    acceptRevision?: boolean;
}, fetchPdf: typeof fetch = fetch) {
    if (options.permission.process !== true || options.permission.retainExcerpts !== true) {
        return throwAppError('PDF processing or excerpt retention is restricted', 'FORBIDDEN');
    }
    const document = await requireStored(() => getVersion(options.id), 'Document not found');
    const input = options.pdf ?? await downloadPdf(document.sourceUrl, fetchPdf);
    if (input.byteLength > maxPdfBytes) return throwAppError('PDF exceeds the size limit', 'PAYLOAD_TOO_LARGE');
    // Hash and parse the same owned bytes, even if the caller reuses its input buffer.
    const pdf = new Uint8Array(input);
    if (Buffer.from(pdf.subarray(0, 5)).toString('ascii') !== '%PDF-') {
        return throwAppError('Invalid PDF signature', 'VALIDATION_ERROR');
    }
    const checksum = createHash('sha256').update(pdf).digest('hex');
    if (document.checksum && document.checksum !== checksum && options.acceptRevision !== true) {
        return throwAppError('The PDF checksum differs from the selected version', 'CONFLICT');
    }
    const origin = 'INDEPENDENT_PDF_EXTRACTION';
    const existing = await findChecksummedVersion(document, checksum);
    if (existing?.ingestionStatus === 'EXTRACTED') {
        return { document: existing, passages: await listPassages(existing.id, origin) };
    }
    const retrievedAt = new Date();
    const passages = await extractPassages(pdf);
    const version = await savePassages(document, checksum, passages, origin, retrievedAt, options.acceptRevision);
    return { document: version, passages: await listPassages(version.id, origin) };
}

// Download only from the original NGX host, within a single time and byte budget.
async function downloadPdf(sourceUrl: string, fetchPdf: typeof fetch) {
    const url = new URL(sourceUrl);
    if (url.origin !== ngxOrigin || url.username || url.password) {
        return throwAppError('PDF destination is restricted', 'FORBIDDEN');
    }
    try {
        const response = await fetchPdf(url, {
            signal: AbortSignal.timeout(15_000), redirect: 'error', headers: { Accept: 'application/pdf' }
        });
        if (!response.ok || !response.body) {
            await response.body?.cancel();
            return throwAppError('PDF download failed', 'SERVICE_UNAVAILABLE');
        }
        if (Number(response.headers.get('content-length')) > maxPdfBytes) {
            await response.body.cancel();
            return throwAppError('PDF exceeds the size limit', 'PAYLOAD_TOO_LARGE');
        }
        if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
            await response.body.cancel();
            return throwAppError('Invalid PDF content type', 'VALIDATION_ERROR');
        }
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        const reader = response.body.getReader();
        try {
            for (;;) {
                const chunk = await reader.read();
                if (chunk.done) break;
                bytes += chunk.value.byteLength;
                if (bytes > maxPdfBytes) return throwAppError('PDF exceeds the size limit', 'PAYLOAD_TOO_LARGE');
                chunks.push(chunk.value);
            }
        } finally {
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
        }
        return Buffer.concat(chunks, bytes);
    } catch (error) {
        if (isAppError(error)) throw error;
        return throwAppError('PDF download failed', 'SERVICE_UNAVAILABLE');
    }
}

// Keep a contiguous excerpt around the first relevant term on a PDF text line.
function selectExcerpt(line: string, pageNumber: number) {
    const text = line.trim();
    const match = financialTerms.exec(text);
    if (!match) return null;
    const start = Math.max(0, match.index - 60);
    return { content: text.slice(start, start + 240).trim(), pageNumber };
}

// Read physical PDF pages in order and keep brief excerpts from relevant extracted lines.
async function extractPassages(pdf: Uint8Array): Promise<PassageDraft[]> {
    const { getDocument: openPdf } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = openPdf({
        data: pdf, isEvalSupported: false, disableFontFace: true,
        useSystemFonts: false, useWasm: false, enableXfa: false, stopAtErrors: true
    });
    try {
        const document = await loading.promise;
        if (document.numPages > maxPages) return throwAppError('PDF exceeds the page limit', 'PAYLOAD_TOO_LARGE');
        const passages: PassageDraft[] = [];
        for (let pageNumber = 1; pageNumber <= document.numPages && passages.length < maxPassages; pageNumber++) {
            const page = await document.getPage(pageNumber);
            const reader = page.streamTextContent().getReader();
            let line = '';
            let characters = 0;
            try {
                while (passages.length < maxPassages) {
                    const chunk = await reader.read();
                    if (chunk.done) {
                        const excerpt = selectExcerpt(line, pageNumber);
                        if (excerpt) passages.push(excerpt);
                        break;
                    }
                    for (const item of chunk.value.items) {
                        if (!('str' in item)) continue;
                        characters += item.str.length;
                        if (characters > 100_000) {
                            return throwAppError('PDF page exceeds the text limit', 'PAYLOAD_TOO_LARGE');
                        }
                        line += item.str;
                        if (!item.hasEOL) continue;
                        const excerpt = selectExcerpt(line, pageNumber);
                        if (excerpt) passages.push(excerpt);
                        line = '';
                        if (passages.length === maxPassages) break;
                    }
                }
            } finally {
                await reader.cancel().catch(() => undefined);
                reader.releaseLock();
                page.cleanup();
            }
        }
        if (!passages.length) return throwAppError('No relevant text could be extracted from the PDF', 'VALIDATION_ERROR');
        return passages;
    } catch (error) {
        if (isAppError(error)) throw error;
        return throwAppError('Invalid PDF or text extraction failed', 'VALIDATION_ERROR');
    } finally {
        await loading.destroy().catch(() => undefined);
    }
}

// Import explicitly permitted verbatim provider excerpts for an already checksummed version.
export async function importTickerngEvidence(id: string, checksum: string, evidence: unknown, authorized: boolean) {
    if (authorized !== true) return throwAppError('Provider excerpt retention is restricted', 'FORBIDDEN');
    const parsed = z.array(passageDraft).min(1).max(maxPassages).safeParse(evidence);
    const digest = checksumSchema.safeParse(checksum);
    if (!parsed.success || !digest.success) return throwAppError('Invalid provider evidence', 'VALIDATION_ERROR');
    const document = await requireStored(() => getVersion(id), 'Document not found');
    if (document.provider !== 'TICKERNG' || document.checksum !== digest.data) {
        return throwAppError('Provider evidence does not match the selected document version', 'CONFLICT');
    }
    const origin = 'TICKERNG_PROVIDED_EVIDENCE';
    await savePassages(document, digest.data, parsed.data, origin);
    return listPassages(id, origin);
}

// Return a stored record or stop with a not-found error.
async function requireStored<T>(lookup: () => Promise<T | null>, message: string): Promise<T> {
    return await lookup() ?? throwAppError(message, 'NOT_FOUND');
}
