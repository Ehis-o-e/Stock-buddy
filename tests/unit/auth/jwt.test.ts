import { describe, expect, it } from 'vitest';
import { signJwt, verifyJwt } from '@app-core/jwt';
import jwt from 'jsonwebtoken';

const secret = 'access-test-secret';
const now = () => Math.floor(Date.now() / 1000);

describe('JWT verification', () => {
    it('accepts a signed access token with the expected claims', () => {
        const expiresAt = now() + 60;
        const token = signJwt('access', secret, 'user', 'session', 'token', expiresAt);
        expect(verifyJwt(token, 'access', secret)).toEqual({ userId: 'user', sessionId: 'session', expiresAt });
    });

    it('rejects a refresh token on an access route', () => {
        const token = signJwt('refresh', secret, 'user', 'session', 'token', now() + 60);
        expect(() => verifyJwt(token, 'access', secret)).toThrow();
    });

    it('rejects expired tokens, incorrect signatures and missing claims', () => {
        const expired = signJwt('access', secret, 'u', 's', 'id', now() - 60);
        const valid = signJwt('access', secret, 'u', 's', 'id', now() + 60);
        const incomplete = jwt.sign({ kind: 'access' }, secret);
        expect(() => verifyJwt(expired, 'access', secret)).toThrow();
        expect(() => verifyJwt(valid, 'access', 'other-secret')).toThrow();
        expect(() => verifyJwt(incomplete, 'access', secret)).toThrow();
    });
});
