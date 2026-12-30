import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PeriodReview } from '../../src/modules/financials/financial-period-review.schema';

export const fixtureFilingUrl = 'https://example.invalid/financial-period-fixture.pdf';
export const accountingFilingUrl = 'https://example.invalid/financial-accounting-fixture.pdf';

/** Create a labeled synthetic filing and an operator review for one fixture issuer. */
export async function writePeriodReview(directory: string, ticker: string, kind: 'DECEMBER' | 'JUNE' | 'TRANSITION' = 'DECEMBER') {
    const pdf = statementPdf();
    const fiscalYear = 2025;
    const start = kind === 'DECEMBER' ? '2025-01-01' : '2024-07-01';
    const end = kind === 'JUNE' ? '2025-06-30' : '2025-12-31';
    const data: PeriodReview = { ticker, documents: { audited: {
        metadata: { title: 'Synthetic annual report', documentType: 'annual', publisher: 'Test fixture',
            sourceUrl: fixtureFilingUrl, checksum: createHash('sha256').update(pdf).digest('hex'), reportingPeriod: '2025' },
        pageCount: 1, providerPagesArePdfPositions: true, providerPages: {}, providerUrls: [], file: 'synthetic.pdf',
        statements: kind === 'DECEMBER' ? [
            { page: 1, heading: 'Statement of Profit or Loss', unit: 'NGN thousand', unitHeading: 'NGN thousand',
                statement: 'INCOME', region: { bottom: 630, top: 770 }, columns: [
                    { heading: 'Full year 2025', scopeHeading: 'Group', basis: 'CONSOLIDATED', start, end, left: 250, right: 380 },
                    { heading: 'Q4 2025', scopeHeading: 'Group', basis: 'CONSOLIDATED', start: '2025-10-01', end, left: 400, right: 530 }
                ] },
            { page: 1, heading: 'Statement of Financial Position', unit: 'NGN thousand', unitHeading: 'NGN thousand',
                statement: 'BALANCE', region: { bottom: 475, top: 625 }, columns: [
                    { heading: '31 December 2025', scopeHeading: 'Group', basis: 'CONSOLIDATED', start: null, end, left: 250, right: 380 }
                ] }
        ] : []
    } }, calendars: [{ fiscalYear, start, end, kind: kind === 'TRANSITION' ? 'TRANSITION' : 'ANNUAL',
        opening: kind === 'JUNE' ? { kind: 'PREVIOUS_CLOSE', document: 'audited', page: 1, close: '2024-06-30',
            continuity: { document: 'audited', page: 1 } } : { kind: 'OPENING_DATE', document: 'audited', page: 1 },
        closing: { document: 'audited', page: 1 } }] };
    await Promise.all([writeFile(join(directory, 'synthetic.pdf'), pdf),
        writeFile(join(directory, `${ticker}.json`), JSON.stringify(data))]);
    return data;
}

/** Return a provider-shaped row using the fixture's exact source page. */
export function financialPeriodRow(ticker: string, period: string, value: string, lineItem = 'Revenue', statement = 'income') {
    return { symbol: ticker, period, lineItem, value, statement, checks: 'ok', scope: 'group', unit: 'NGN thousand',
        source: { url: fixtureFilingUrl, page: 1, row: lineItem } };
}

/** Provide group columns, accounting-note citations, and the corresponding synthetic source edition. */
export async function writeAccountingReview(directory: string, ticker: string) {
    const page = { document: 'audit', page: 1 };
    const years = [2025, 2024];
    const pdf = statementPdf([
        [35, 750, 'Statement of Profit or Loss'], [35, 730, 'NGN thousand'], [260, 710, 'Group'],
        [260, 690, 'Full year 2025'], [410, 690, 'Full year 2024'],
        [35, 670, 'Profit for the year'], [260, 670, '110'], [410, 670, '100'],
        [35, 650, 'Net interest income'], [260, 650, '120'], [410, 650, '100'],
        [35, 630, 'Profit attributable to'], [35, 610, 'Equity holders of the parent entity'], [260, 610, '100'], [410, 610, '90'],
        [35, 590, 'Earnings per share'], [35, 575, 'Naira per share'],
        [35, 555, 'Basic'], [260, 555, '3'], [410, 555, '2'],
        [35, 535, 'Diluted'], [260, 535, '2.70'], [410, 535, '1.80'],
        [35, 495, 'Statement of Financial Position'], [35, 475, 'NGN thousand'], [260, 455, 'Group'],
        [260, 435, '31 December 2025'], [410, 435, '31 December 2024'],
        [35, 415, 'Total Assets'], [260, 415, '1,200'], [410, 415, '1,000'],
        [35, 395, 'Total Equity'], [260, 395, '550'], [410, 395, '500'],
        [35, 375, 'Non-controlling interests in equity'], [260, 375, '50'], [410, 375, '40'],
        [35, 355, 'Ordinary shareholders equity'], [410, 355, '450'],
        [35, 300, 'Accounting notes'], [35, 280, 'Preference equity is NGN 10000 in both fiscal years'],
        [35, 260, 'Preference earnings are NGN 6000 in both fiscal years'],
        [35, 240, 'Ordinary share basis is comparable across both fiscal years']
    ]);
    const columns = years.map((year, index) => ({ heading: `Full year ${year}`, scopeHeading: 'Group',
        basis: 'CONSOLIDATED' as const, start: `${year}-01-01`, end: `${year}-12-31`, left: 250 + 150 * index, right: 380 + 150 * index }));
    const review: PeriodReview = { ticker, documents: { audit: {
        metadata: { title: 'Synthetic accounting report', documentType: 'annual', publisher: 'Test fixture', sourceUrl: accountingFilingUrl,
            checksum: createHash('sha256').update(pdf).digest('hex'), reportingPeriod: '2025' },
        pageCount: 1, providerPagesArePdfPositions: true, providerPages: {}, providerUrls: [], file: 'accounting.pdf',
        statements: [{ page: 1, heading: 'Statement of Profit or Loss', unit: 'NGN thousand', unitHeading: 'NGN thousand',
            statement: 'INCOME', region: { bottom: 510, top: 770 }, columns,
            parentProfit: { heading: 'Profit attributable to', label: 'Equity holders of the parent entity', region: { bottom: 600, top: 640 } },
            earningsPerShare: { heading: 'Earnings per share', unitHeading: 'Naira per share', unit: 'NGN per share',
                region: { bottom: 520, top: 600 } }
        }, { page: 1, heading: 'Statement of Financial Position', unit: 'NGN thousand', unitHeading: 'NGN thousand',
            statement: 'BALANCE', region: { bottom: 340, top: 510 }, columns: columns.map((column) => ({ ...column,
                start: null, heading: `31 December ${column.end.slice(0, 4)}` })) }]
    } }, calendars: years.map((year) => ({ fiscalYear: year, kind: 'ANNUAL', start: `${year}-01-01`, end: `${year}-12-31`,
        opening: { ...page, kind: 'OPENING_DATE' }, closing: page })),
    accounting: years.map((year) => ({ end: `${year}-12-31`, basis: 'CONSOLIDATED',
        earningsPerShare: { basisKey: 'Synthetic comparable ordinary share basis', source: page },
        nonOrdinaryEquity: { amount: '10000', currency: 'NGN', source: page },
        nonOrdinaryEarnings: { amount: '6000', currency: 'NGN', source: page } })) };
    await Promise.all([writeFile(join(directory, 'accounting.pdf'), pdf),
        writeFile(join(directory, `${ticker}.json`), JSON.stringify(review))]);
}

/** Write a small ASCII PDF so the tests exercise actual positioned PDF text and avoid third-party report contents. */
function statementPdf(rows: Array<[number, number, string]> = [
        [35, 750, 'Statement of Profit or Loss'], [35, 730, 'NGN thousand'], [260, 710, 'Group'],
        [260, 690, 'Full year 2025'], [410, 690, 'Q4 2025'],
        [35, 670, 'Revenue'], [260, 670, '130'], [410, 670, '35'],
        [35, 650, 'Gross Profit'], [260, 650, '75'], [410, 650, '75'],
        [35, 605, 'Statement of Financial Position'], [35, 585, 'NGN thousand'], [260, 565, 'Group'],
        [260, 545, '31 December 2025'], [35, 525, 'Total Assets'], [260, 525, '200']
]) {
    const text = rows.map(([x, y, label]) => `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${label}) Tj ET`).join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        `<< /Length ${text.length} >>\nstream\n${text}\nendstream`
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((object, index) => {
        const offset = pdf.length;
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    return `${pdf}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
