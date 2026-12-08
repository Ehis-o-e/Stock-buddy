import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().refine((value) => Buffer.byteLength(value, 'utf8') <= 72, {
    message: 'Password must be at most 72 bytes'
});

export const signupSchema = z.object({ email, password: z.string().min(12).pipe(password) });
export const loginSchema = z.object({ email, password: z.string().min(1).pipe(password) });
export type Credentials = z.infer<typeof loginSchema>;
