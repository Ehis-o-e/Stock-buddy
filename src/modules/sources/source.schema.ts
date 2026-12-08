import { z } from 'zod';

const text = z.string().trim().min(1).max(500);
const optionalText = text.nullish();
export const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/i).transform((value) => value.toLowerCase());
const originalUrl = z.url({ protocol: /^https$/ }).max(2048).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
});
const filingDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
    .transform((value) => new Date(value));

export const documentParams = z.object({ id: z.uuid() });
export const documentQuery = z.object({
    limit: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(50)).default(20),
    offset: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().max(10_000)).default(0)
});

export const sourceRecord = z.object({
    externalId: optionalText,
    title: text,
    documentType: text,
    sourceUrl: originalUrl,
    publisher: text,
    publishedAt: filingDate.nullish(),
    reportingPeriod: optionalText,
    revision: optionalText,
    checksum: checksumSchema.nullish()
});

// FilingsResult from the OpenAPI spec, plus the SHA-256 field observed in the live response.
export const tickerngFilings = z.object({
    symbol: text,
    count: z.number().int().nonnegative(),
    filings: z.array(z.object({
        id: text,
        title: text,
        kind: text,
        fiscalYear: z.number().int().min(1).max(9999).nullish(),
        sourceUrl: originalUrl,
        filedAt: filingDate.nullish(),
        sha256: checksumSchema.nullish()
    })).max(1000)
}).refine(({ count, filings }) => count === filings.length);

export const passageDraft = z.object({
    content: z.string().trim().min(1).max(500),
    pageNumber: z.number().int().positive().max(2_147_483_647).nullish().transform((value) => value ?? null),
    section: optionalText
});

export type DocumentQuery = z.infer<typeof documentQuery>;
export type SourceRecord = z.infer<typeof sourceRecord>;
export type PassageDraft = z.infer<typeof passageDraft>;
