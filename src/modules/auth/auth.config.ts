import { z } from 'zod';

const env = z.object({
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    APP_ORIGIN: z.url()
}).refine((config) => config.JWT_ACCESS_SECRET !== config.JWT_REFRESH_SECRET, {
    message: 'Access and refresh secrets must be different'
});

export function getAuthConfig() {
    const config = env.parse({
        ...process.env,
        APP_ORIGIN: process.env.APP_ORIGIN ?? process.env.CORS_ORIGIN
    });
    return {
        accessSecret: config.JWT_ACCESS_SECRET,
        refreshSecret: config.JWT_REFRESH_SECRET,
        origin: new URL(config.APP_ORIGIN).origin,
        secureCookies: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging'
    };
}

export const ACCESS_SECONDS = 15 * 60;
export const REFRESH_SECONDS = 30 * 24 * 60 * 60;
