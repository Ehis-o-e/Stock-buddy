import type { Prisma } from '@prisma/client';
import { repositoryClient, runRepositoryTransaction } from '@app-core/repository';
import { fuzzyFragments, matchesFuzzyName, normalizeName } from './company-matching';
import { NGX, type CompanyAliasDraft, type CompanyCandidate } from './company.types';

const companyFields = {
    id: true, ticker: true, exchange: true, name: true, description: true,
    listingStatus: true, sourceUrl: true, source: true, lastQuoteDate: true, lastSyncedAt: true,
    sector: { select: { id: true, name: true } },
    aliases: {
        select: { alias: true, verificationStatus: true },
        orderBy: { normalizedAlias: 'asc' }
    }
} satisfies Prisma.CompanySelect;

type CompanyProfile = Prisma.CompanyGetPayload<{ select: typeof companyFields }>;
type CompanySearch = {
    query: string;
    ticker: string;
    sector?: string;
    limit: number;
    after?: { rank: number; ticker: string };
};

// Get the stored issuer by its exchange and ticker.
export const findByTicker = (ticker: string) => repositoryClient.company.findUnique({
    where: { exchange_ticker: { exchange: NGX, ticker } }, select: companyFields
});

// Return profiles from the strongest exact tier in a single database query.
async function findExactCompanies({ query, ticker, sector, limit, after }: CompanySearch) {
    const rows = await repositoryClient.$queryRaw<Array<CompanyProfile & { rank: number; ambiguous: boolean }>>`
        WITH matches AS (
            SELECT id AS "companyId", 1 AS rank FROM "Company"
            WHERE exchange = ${NGX} AND ticker = ${ticker}
            UNION ALL
            SELECT id, 2 FROM "Company"
            WHERE exchange = ${NGX} AND "normalizedName" = ${query}
            UNION ALL
            SELECT "companyId", 3 FROM "CompanyAlias"
            WHERE "normalizedAlias" = ${query} AND "verificationStatus" = 'VERIFIED'
        ), eligible AS (
            SELECT c.id, c.ticker, min(m.rank) AS rank
            FROM matches m
            JOIN "Company" c ON c.id = m."companyId"
            JOIN "Sector" s ON s.id = c."sectorId"
            WHERE c.exchange = ${NGX}
              AND (${sector ?? null}::text IS NULL OR s."normalizedName" = ${sector ?? null})
            GROUP BY c.id, c.ticker
        ), best AS (
            SELECT id, ticker, rank, count(*) OVER () > 1 AS ambiguous
            FROM eligible WHERE rank = (SELECT min(rank) FROM eligible)
        ), page AS (
            SELECT id, rank, ambiguous FROM best
            WHERE (${after?.rank ?? null}::int IS NULL OR (rank, ticker) > (${after?.rank ?? null}::int, ${after?.ticker ?? null}::text))
            ORDER BY ticker LIMIT ${limit + 1}
        )
        SELECT c.id, c.ticker, c.exchange, c.name, c.description, c."listingStatus"::text,
               c."sourceUrl", c.source, c."lastQuoteDate", c."lastSyncedAt", p.rank, p.ambiguous,
               jsonb_build_object('id', s.id, 'name', s.name) AS sector,
               COALESCE((
                   SELECT jsonb_agg(jsonb_build_object('alias', a.alias, 'verificationStatus', a."verificationStatus")
                                    ORDER BY a."normalizedAlias")
                   FROM "CompanyAlias" a WHERE a."companyId" = c.id
               ), '[]'::jsonb) AS aliases
        FROM page p
        JOIN "Company" c ON c.id = p.id
        JOIN "Sector" s ON s.id = c."sectorId"
        ORDER BY c.ticker
    `;
    const last = rows[limit - 1];
    return {
        companies: rows.slice(0, limit).map(({ rank: _rank, ambiguous: _ambiguous, ...company }) => company),
        ambiguous: rows[0]?.ambiguous ?? false,
        bestRank: rows[0]?.rank,
        next: rows.length > limit ? { rank: last.rank, ticker: last.ticker } : undefined
    };
}

// List the fallback matching rules. Browse requests have one unfiltered tier.
function searchTiers(query: string): Array<{ rank: number; match: Prisma.CompanyWhereInput }> {
    if (!query) return [{ rank: 0, match: {} }];
    return [
        { rank: 4, match: { aliases: { some: { normalizedAlias: query, sourceType: 'GENERATED' } } } },
        { rank: 5, match: { normalizedName: { contains: query } } },
        { rank: 6, match: { aliases: { some: { normalizedAlias: { contains: query } } } } }
    ];
}

// Fetch a limited candidate set before comparing spellings in TypeScript.
async function findFuzzyCompanies(query: string, base: Prisma.CompanyWhereInput, stronger: Prisma.CompanyWhereInput[]) {
    if (query.length < 4) return [];
    const fragments = fuzzyFragments(query);
    if (!fragments.length) return [];
    const candidates = await repositoryClient.company.findMany({
        where: {
            ...base,
            NOT: stronger,
            OR: fragments.flatMap((fragment) => [
                { normalizedName: { contains: fragment } },
                { aliases: { some: { normalizedAlias: { contains: fragment } } } }
            ])
        },
        select: { ...companyFields, normalizedName: true },
        orderBy: { ticker: 'asc' },
        take: 200
    });
    return candidates
        .filter(({ normalizedName, aliases }) => matchesFuzzyName(query, [
            normalizedName, ...aliases.map(({ alias }) => normalizeName(alias))
        ]))
        .map(({ normalizedName: _normalizedName, ...company }) => company);
}

// Read only enough rows to fill the page and determine whether another page exists.
export async function findCompanies(input: CompanySearch) {
    const { query, sector, limit, after } = input;
    if (query && (!after || after.rank <= 3)) {
        const exact = await findExactCompanies(input);
        if (exact.companies.length || after) return exact;
    }
    const base = { exchange: NGX, ...(sector && { sector: { normalizedName: sector } }) };
    const ranked: Array<{ rank: number; company: CompanyProfile }> = [];
    const stronger: Prisma.CompanyWhereInput[] = [];
    let ambiguous = false;
    let foundBest = false;
    const take = limit + 1;

    for (const { rank, match } of searchTiers(query)) {
        // Each company appears only in its highest matching tier.
        const where = { ...base, AND: [match], NOT: [...stronger] };
        stronger.push(match);
        if (!foundBest && after && rank <= after.rank) {
            const count = await repositoryClient.company.count({ where, take: 2 });
            foundBest = count > 0;
            ambiguous = Boolean(query) && count > 1;
        }
        if (after && rank < after.rank) continue;

        const companies = await repositoryClient.company.findMany({
            where: { ...where, ...(after?.rank === rank && { ticker: { gt: after.ticker } }) },
            select: companyFields,
            orderBy: { ticker: 'asc' },
            take: take - ranked.length
        });
        if (!foundBest && companies.length) {
            foundBest = true;
            ambiguous = Boolean(query) && companies.length > 1;
        }
        ranked.push(...companies.map((company) => ({ rank, company })));
        if (ranked.length === take) break;
    }

    if (ranked.length < take && query) {
        const fuzzy = await findFuzzyCompanies(query, base, stronger);
        if (!foundBest) ambiguous = fuzzy.length > 1;
        let page = fuzzy;
        if (after?.rank === 7) {
            const cursorIndex = fuzzy.findIndex(({ ticker: symbol }) => symbol === after.ticker);
            page = cursorIndex >= 0
                ? fuzzy.slice(cursorIndex + 1)
                : fuzzy.filter(({ ticker: symbol }) => symbol > after.ticker);
        }
        ranked.push(...page.slice(0, take - ranked.length).map((company) => ({ rank: 7, company })));
    }

    const last = ranked[limit - 1];
    return {
        companies: ranked.slice(0, limit).map(({ company }) => company),
        ambiguous,
        bestRank: ranked[0]?.rank,
        next: ranked.length > limit ? { rank: last.rank, ticker: last.company.ticker } : undefined
    };
}

// Upsert the issuer and its sector and save aliases in the same transaction.
export function saveCompany(
    candidate: CompanyCandidate, normalizedName: string, normalizedSector: string, aliases: CompanyAliasDraft[]
) {
    return runRepositoryTransaction(async (client) => {
        const sector = await client.sector.upsert({
            where: { normalizedName: normalizedSector },
            create: { name: candidate.sector, normalizedName: normalizedSector },
            update: { normalizedName: normalizedSector }
        });
        const company = await client.company.upsert({
            where: { exchange_ticker: { exchange: NGX, ticker: candidate.ticker } },
            create: {
                name: candidate.name, normalizedName, ticker: candidate.ticker, exchange: NGX,
                sectorId: sector.id, source: candidate.source, listingStatus: candidate.listingStatus,
                lastSyncedAt: new Date()
            },
            // A fixture can never overwrite an existing issuer's real metadata.
            update: { ticker: candidate.ticker }
        });
        if (company.source === candidate.source && aliases.length) {
            await client.companyAlias.createMany({
                data: aliases.map((alias) => ({ ...alias, companyId: company.id })),
                skipDuplicates: true
            });
        }
    });
}
