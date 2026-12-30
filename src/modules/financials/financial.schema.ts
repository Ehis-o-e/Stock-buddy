import { z } from 'zod';
import { scopeQuery, statementQuery } from '../financial-normalization/financial-metric.schema';

const text = z.string().trim().min(1).max(500);
const pageSize = z.string().regex(/^\d{1,2}$/).transform(Number)
    .pipe(z.number().int().min(1).max(50));
const year = z.string().regex(/^\d{4}$/).transform(Number)
    .pipe(z.number().int().min(1).max(9999));

export const financialQuery = z.object({
    year: year.optional(),
    period: text.max(40).optional(),
    statement: statementQuery.default('all'),
    scope: scopeQuery.default('group'),
    limit: pageSize.default(20),
    cursor: z.string().regex(/^[A-Za-z0-9_-]+$/).max(200).optional()
});

export type FinancialQuery = z.infer<typeof financialQuery>;
