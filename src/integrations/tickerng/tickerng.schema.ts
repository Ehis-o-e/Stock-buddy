import { z } from 'zod';
import { normalizeName } from '../../modules/companies/company-matching';
import { tickerSchema } from '../../modules/companies/company.schema';

// This schema describes the synthetic fixture contract. The live payload is unverified.
const name = z.string().trim().min(1).max(160).refine((value) => normalizeName(value).length > 0);

export const tickerngFixtureResponse = z.object({
    companies: z.array(z.object({
        symbol: tickerSchema,
        name,
        sector: name,
        aliases: z.array(name).max(20)
    })).max(25)
});

// Live list records can omit the company name or sector. Those rows cannot be imported.
export const tickerngCompanyPage = z.object({
    count: z.number().int().nonnegative(),
    limit: z.number().int().min(1).max(200),
    offset: z.number().int().nonnegative(),
    companies: z.array(z.object({
        symbol: tickerSchema,
        companyName: name.nullish(),
        sector: name.nullish(),
        listed: z.boolean().optional(),
        aliases: z.array(name).max(50).optional()
    })).max(200)
});

export const tickerngCompanyProfile = z.object({
    symbol: tickerSchema,
    companyName: name,
    sector: name
});
