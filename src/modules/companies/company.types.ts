import type { CompanyAliasSource, CompanyAliasVerification } from '@prisma/client';

export const NGX = 'NGX';

export type CompanyCandidate = {
    ticker: string;
    name: string;
    sector: string;
    verifiedAliases: string[];
    source: 'TICKERNG' | 'TICKERNG_FIXTURE';
    listingStatus?: 'ACTIVE';
};

export type CompanyAliasDraft = {
    alias: string;
    normalizedAlias: string;
    sourceType: CompanyAliasSource;
    verificationStatus: CompanyAliasVerification;
};

export type ProviderLookup = { kind: 'ticker' | 'search'; value: string };
export type CompanyProvider = (lookup: ProviderLookup) => Promise<CompanyCandidate[]>;
