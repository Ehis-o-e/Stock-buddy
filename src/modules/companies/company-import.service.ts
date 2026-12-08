import { normalizeName, withoutLegalSuffix } from './company-matching';
import { saveCompany } from './company.repository';
import type { CompanyAliasDraft, CompanyCandidate } from './company.types';

// Save a resolved issuer with its suffix-free name and any aliases supplied by the provider.
export function importCompany(candidate: CompanyCandidate) {
    const normalizedName = normalizeName(candidate.name);
    const shortName = withoutLegalSuffix(normalizedName);
    const aliases = new Map<string, CompanyAliasDraft>();

    if (shortName !== normalizedName) {
        aliases.set(shortName, { alias: shortName, normalizedAlias: shortName,
            sourceType: 'GENERATED', verificationStatus: 'UNVERIFIED' });
    }
    for (const alias of candidate.verifiedAliases) {
        const normalizedAlias = normalizeName(alias);
        if (normalizedAlias !== normalizedName) {
            aliases.set(normalizedAlias, { alias, normalizedAlias, sourceType: 'PROVIDER', verificationStatus: 'VERIFIED' });
        }
    }

    return saveCompany(candidate, normalizedName, normalizeName(candidate.sector), [...aliases.values()]);
}
