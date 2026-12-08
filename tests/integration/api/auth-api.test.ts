import { randomUUID } from 'node:crypto';
import prisma from '@app-core/db';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app';

const enabled = process.env.RUN_DB_TESTS === 'true';
const authPath = '/api/v1/auth';
const password = 'a long test password';

function refreshCookie(response: request.Response) {
    const cookies: unknown = response.headers['set-cookie'];
    if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') {
        throw new Error('Expected refresh cookie');
    }
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('SameSite=Strict');
    return cookies[0].split(';', 1)[0];
}

describe.skipIf(!enabled)('JWT auth API', () => {
    const emails: string[] = [];
    const credentials = () => {
        const email = `test-${randomUUID()}@example.com`;
        emails.push(email);
        return { email, password };
    };

    afterAll(async () => {
        try {
            await prisma.user.deleteMany({ where: { email: { in: emails } } });
        } finally {
            await prisma.$disconnect();
        }
    });

    it('keeps the health endpoint compatible with Stockbuddy’s gateway', async () => {
        const response = await request(createApp()).get('/health').expect(200);
        expect(response.body).toEqual({
            success: true,
            message: 'Server is healthy',
            timestamp: expect.any(String)
        });
    });

    it('starts without JWT secrets and leaves auth routes disabled by default', async () => {
        vi.stubEnv('AUTH_ENABLED', undefined);
        vi.stubEnv('JWT_ACCESS_SECRET', undefined);
        vi.stubEnv('JWT_REFRESH_SECRET', undefined);
        try {
            const api = request(createApp());
            await api.get('/health').expect(200);
            await api.post(authPath + '/login').expect(404);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('guards browser POSTs, rotates refresh credentials and revokes on reuse', async () => {
        const api = request(createApp({ enableAuth: true }));
        const account = credentials();
        await api.post(authPath + '/signup').set('Origin', 'https://other.example').send(account).expect(403);
        const signup = await api.post(authPath + '/signup').send(account).expect(201);
        const cookie = refreshCookie(signup);
        expect(signup.body.data.refreshToken).toBeUndefined();
        await api.get(authPath + '/me').set('Authorization', 'Bearer ' + signup.body.data.accessToken).expect(200);
        await api.get(authPath + '/me').set('Authorization', 'Bearer ' + cookie.split('=')[1]).expect(401);

        const rotated = await api.post(authPath + '/refresh').set('Cookie', cookie).expect(200);
        const replacement = refreshCookie(rotated);
        expect(replacement).not.toBe(cookie);
        await api.post(authPath + '/refresh').set('Cookie', cookie).expect(401);
        await api.post(authPath + '/refresh').set('Cookie', replacement).expect(401);
    });

    it('allows login and revokes the refresh session on logout', async () => {
        const api = request(createApp({ enableAuth: true }));
        const account = credentials();
        await api.post(authPath + '/signup').send(account).expect(201);
        await api.post(authPath + '/login').send({ ...account, password: 'incorrect' }).expect(401);
        const login = await api.post(authPath + '/login').send(account).expect(200);
        const cookie = refreshCookie(login);
        const logout = await api.post(authPath + '/logout').set('Cookie', cookie).expect(204);
        expect(logout.headers['set-cookie'][0]).toContain('refresh_token=;');
        await api.post(authPath + '/refresh').set('Cookie', cookie).expect(401);
    });

    it('allows only one concurrent refresh of a session', async () => {
        const api = request(createApp({ enableAuth: true }));
        const signup = await api.post(authPath + '/signup').send(credentials()).expect(201);
        const cookie = refreshCookie(signup);
        const attempts = await Promise.all([
            api.post(authPath + '/refresh').set('Cookie', cookie),
            api.post(authPath + '/refresh').set('Cookie', cookie)
        ]);
        expect(attempts.map(({ status }) => status).sort()).toEqual([200, 401]);
        const winner = attempts.find(({ status }) => status === 200);
        if (!winner) {
            throw new Error('Expected one refresh to succeed');
        }
        await api.post(authPath + '/refresh').set('Cookie', refreshCookie(winner)).expect(401);
    });
});
