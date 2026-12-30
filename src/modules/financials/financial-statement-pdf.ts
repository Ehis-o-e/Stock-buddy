import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { Prisma } from '@prisma/client';
import { metricCandidates, normalizeLineItem } from '../financial-normalization/financial-dictionary';
import type { FinancialMetricDraft } from '../financial-normalization/financial-metric.schema';
import { readFinancialUnit, scaleAmount } from '../financial-normalization/financial-units';
import type { ReviewedDocument, ReviewedStatementPage } from './financial-period-review.schema';

type TextItem = { str: string; transform: number[]; width: number };
type TextLine = { y: number; items: TextItem[] };
type StatementPage = { review: ReviewedStatementPage; lines: TextLine[] };
const maxPdfBytes = 25 * 1024 * 1024;

/** Read the registered physical pages of the approved local PDF. A different checksum invalidates the layout. */
export async function readStatementPages(file: string, review: ReviewedDocument): Promise<StatementPage[]> {
    const handle = await open(file, 'r');
    let pdf: Uint8Array;
    try {
        const { size } = await handle.stat();
        if (size > maxPdfBytes) throw new Error('Reviewed filing exceeds the PDF size limit');
        const buffer = new Uint8Array(size + 1);
        let offset = 0;
        while (offset < buffer.length) {
            const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== size) throw new Error('Reviewed filing changed during read');
        pdf = buffer.subarray(0, size);
    } finally {
        await handle.close();
    }
    if (createHash('sha256').update(pdf).digest('hex') !== review.metadata.checksum) {
        throw new Error('Reviewed filing checksum does not match');
    }
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = getDocument({ data: pdf, isEvalSupported: false, disableFontFace: true,
        useSystemFonts: false, useWasm: false, enableXfa: false, stopAtErrors: true });
    try {
        const document = await loading.promise;
        if (document.numPages !== review.pageCount) throw new Error('Reviewed filing page count does not match');
        const pages = new Map<number, TextLine[]>();
        for (const number of new Set(review.statements.map(({ page }) => page))) {
            const page = await document.getPage(number);
            const { items } = await page.getTextContent();
            if (items.length > 20_000) throw new Error('Reviewed statement page exceeds the text item limit');
            const text = items.filter((item): item is Extract<typeof item, { str: string }> => 'str' in item);
            pages.set(number, groupLines(text.filter(({ str }) => !!str.trim())));
            page.cleanup();
        }
        return review.statements.map((review) => ({ review, lines: pages.get(review.page)! }));
    } finally {
        await loading.destroy();
    }
}

/** Return every plausible cell so equal amounts in different periods can be treated as ambiguous. */
export function matchStatementCells(row: FinancialMetricDraft, pages: StatementPage[]) {
    return pages.flatMap(({ review, lines: pageLines }) => {
        if (review.statement !== row.statementType) return [];
        const eps = row.metricCode === 'BASIC_EPS' || row.metricCode === 'DILUTED_EPS' ? review.earningsPerShare : undefined;
        const unit = readFinancialUnit(eps?.unit ?? review.unit);
        if (!unit || unit.currency !== row.currency || unit.kind !== (row.unitKind ?? 'CURRENCY')) return [];
        const region = review.region;
        const lines = region ? pageLines.filter(({ y }) => y >= region.bottom && y < region.top) : pageLines;
        const text = lines.map(({ items }) => lineText(items));
        if (!containsHeading(text, review.heading)) return [];
        const parent = row.metricCode === 'PROFIT_ATTRIBUTABLE_TO_OWNERS' ? review.parentProfit : undefined;
        const section = eps ?? parent;
        const metricArea = section ? lines.filter(({ y }) => y >= section.region.bottom && y < section.region.top) : lines;
        const metricText = metricArea.map(({ items }) => lineText(items));
        if (!containsHeading(eps ? metricText : text, eps?.unitHeading ?? review.unitHeading) ||
            (section && !containsHeading(metricText, section.heading))) return [];
        const boundary = Math.min(...review.columns.map(({ left }) => left));
        const metrics = metricArea.filter(({ items }) => {
            const label = lineText(items.filter((item) => item.transform[4] + item.width <= boundary));
            if (eps && normalizeLineItem(label) === (row.metricCode === 'BASIC_EPS' ? 'basic' : 'diluted')) return true;
            if (parent && normalizeLineItem(label) === normalizeLineItem(parent.label)) return true;
            const candidates = metricCandidates(label);
            return candidates?.size === 1 && candidates.has(row.metricCode);
        });
        if (metrics.length !== 1) return [];
        return review.columns.flatMap((column) => {
            if (column.basis !== row.statementBasis || !containsHeading(text, column.scopeHeading)) return [];
            const inColumn = (item: TextItem) => item.transform[4] >= column.left &&
                item.transform[4] + item.width <= column.right;
            if (!containsHeading(lines.map(({ items }) => lineText(items.filter(inColumn))), column.heading)) return [];
            const value = readAmount(lineText(metrics[0].items.filter(inColumn)));
            return value !== null && scaleAmount(value, unit.exponent).eq(row.value)
                ? [{ page: review.page, start: column.start, end: column.end }] : [];
        });
    });
}

/** Keep items on the same text baseline together and retain their original horizontal positions. */
function groupLines(items: TextItem[]) {
    const lines: TextLine[] = [];
    for (const item of [...items].sort((left, right) => right.transform[5] - left.transform[5])) {
        const line = lines[lines.length - 1];
        if (line && Math.abs(line.y - item.transform[5]) <= 1) line.items.push(item);
        else lines.push({ y: item.transform[5], items: [item] });
    }
    return lines;
}

/** Rejoin tokens after grouping them into a statement row or column. */
function lineText(items: TextItem[]) {
    return [...items].sort((left, right) => left.transform[4] - right.transform[4])
        .map(({ str }) => str.trim()).join(' ');
}

/** Match printed phrases on word boundaries. */
function containsHeading(lines: string[], heading: string) {
    const expected = `_${normalizeLineItem(heading)}_`;
    return lines.some((line) => `_${normalizeLineItem(line)}_`.includes(expected));
}

/** Blank and dash cells carry no amount. Accept standard grouping and accounting negatives. */
function readAmount(text: string) {
    const amount = text.startsWith('(') && text.endsWith(')') ? `-${text.slice(1, -1)}` : text;
    if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(amount)) return null;
    return new Prisma.Decimal(amount.replace(/,/g, ''));
}
