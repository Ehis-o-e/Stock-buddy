import { throwAppError } from '@app-core/errors';
import type { CompanyCandidate } from './company.types';

const legalSuffixes = ['public limited company', 'p l c', 'limited', 'plc', 'ltd'];

// Normalize names for case-insensitive matching and treat punctuation as a word break.
export function normalizeName(value: string): string {
    const words: string[] = [];
    let word = '';
    for (const character of value.normalize('NFKC').toLowerCase()) {
        const isLetter = character.toUpperCase() !== character;
        const isDigit = character >= '0' && character <= '9';
        if (isLetter || isDigit) {
            word += character;
        } else if (word) {
            words.push(word);
            word = '';
        }
    }
    if (word) {
        words.push(word);
    }
    return words.join(' ');
}

// Drop a known suffix from the end of an issuer name.
export function withoutLegalSuffix(name: string): string {
    const suffix = legalSuffixes.find((ending) => name.endsWith(' ' + ending));
    return suffix ? name.slice(0, -(suffix.length + 1)) : name;
}

// Put ticker input in the same format as saved symbols.
export function normalizeTicker(value: string): string {
    return value.trim().toUpperCase();
}

// Check the allowed ticker format before lookup.
export function isTicker(value: string): boolean {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const digits = '0123456789';
    const allowed = letters + digits + '.-';
    return value.length > 0 && value.length <= 20 &&
        letters.includes(value.charAt(0)) &&
        Array.from(value).every((character) => allowed.includes(character));
}

// A provider response for another ticker cannot confirm that the requested ticker is missing.
export function resolveTicker(candidates: CompanyCandidate[], ticker: string) {
    const matches = candidates.filter((company) => company.ticker === ticker);
    if (candidates.length && !matches.length) {
        return throwAppError('Company provider returned a different ticker', 'COMPANY_PROVIDER_INVALID_RESPONSE');
    }
    return matches;
}

// Rank exact matches ahead of name and alias prefixes.
function rankCandidate(company: CompanyCandidate, ticker: string, query: string): number {
    const fullName = normalizeName(company.name);
    const aliases = company.verifiedAliases.map(normalizeName);
    if (company.ticker === ticker) return 1;
    if (fullName === query) return 2;
    if (aliases.includes(query)) return 3;
    if (withoutLegalSuffix(fullName) === query) return 4;
    if (fullName.startsWith(query + ' ') || aliases.some((alias) => alias.startsWith(query + ' '))) return 5;
    return Infinity;
}

// Keep the strongest matching candidates and preserve ties for the caller to resolve.
export function resolveCandidates(candidates: CompanyCandidate[], value: string, sector?: string) {
    const query = normalizeName(value);
    const ticker = normalizeTicker(value);
    let bestRank = Infinity;
    const matches = new Map<string, CompanyCandidate>();
    for (const company of candidates) {
        if (sector && normalizeName(company.sector) !== sector) {
            continue;
        }
        const rank = rankCandidate(company, ticker, query);
        if (!Number.isFinite(rank) || rank > bestRank) {
            continue;
        }
        if (rank < bestRank) {
            matches.clear();
            bestRank = rank;
        }
        matches.set(company.ticker, company);
    }
    return [...matches.values()];
}

// Build overlapping fragments for finding likely spelling matches.
function trigrams(value: string) {
    const padded = '  ' + value + ' ';
    const fragments = new Set<string>();
    for (let index = 0; index < padded.length - 2; index++) {
        fragments.add(padded.slice(index, index + 3));
    }
    return fragments;
}

// Keep the database lookup selective and cap the number of substring conditions.
export function fuzzyFragments(query: string) {
    return [...trigrams(query)].filter((fragment) => !fragment.includes(' ')).slice(0, 24);
}

// Match a typo against any part of an official name or alias.
export function matchesFuzzyName(query: string, names: string[]) {
    const expected = trigrams(query);
    return names.some((name) => {
        const actual = trigrams(name);
        const shared = [...expected].filter((fragment) => actual.has(fragment)).length;
        return shared >= Math.ceil(expected.size / 2);
    });
}
