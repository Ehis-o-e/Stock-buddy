import jwt from 'jsonwebtoken';

type TokenKind = 'access' | 'refresh';

export function signJwt(
    kind: TokenKind, secret: string, subject: string, sessionId: string, tokenId: string, expiresAt: number
) {
    return jwt.sign({ kind, sid: sessionId, exp: expiresAt }, secret, {
        algorithm: 'HS256', subject, jwtid: tokenId
    });
}

export function verifyJwt(token: string, kind: TokenKind, secret: string) {
    const claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof claims === 'string' || claims.kind !== kind ||
        typeof claims.sub !== 'string' || typeof claims.sid !== 'string' ||
        typeof claims.jti !== 'string' || typeof claims.exp !== 'number') {
        throw new Error('Invalid token claims');
    }
    return { userId: claims.sub, sessionId: claims.sid, expiresAt: claims.exp };
}

