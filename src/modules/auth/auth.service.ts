import { createHash, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { isPrismaUniqueConstraintError, throwAppError } from '@app-core/errors';
import { signJwt, verifyJwt } from '@app-core/jwt';
import { MESSAGES } from '@app-core/messages';
import { runRepositoryTransaction, type RepositoryContext } from '@app-core/repository';
import { ACCESS_SECONDS, REFRESH_SECONDS, getAuthConfig } from './auth.config';
import { createSession, revokeSession, rotateSession } from './auth-session.repository';
import { createUser, findActiveUser, findUserByEmail } from './user.repository';

type AuthConfig = ReturnType<typeof getAuthConfig>;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const nowSeconds = () => Math.floor(Date.now() / 1000);
const invalidToken = () => throwAppError(MESSAGES.AUTH.INVALID_TOKEN, 'UNAUTHORIZED');

export function createAuthService(config: AuthConfig) {
    function issueTokens(userId: string, sessionId: string, refreshExpiry: number) {
        return {
            accessToken: signJwt('access', config.accessSecret, userId, sessionId, randomUUID(),
                nowSeconds() + ACCESS_SECONDS),
            refreshToken: signJwt('refresh', config.refreshSecret, userId, sessionId, randomUUID(), refreshExpiry),
            expiresAt: new Date(refreshExpiry * 1000)
        };
    }

    async function startSession(userId: string, context?: RepositoryContext) {
        const id = randomUUID();
        const tokens = issueTokens(userId, id, nowSeconds() + REFRESH_SECONDS);
        await createSession({ id, userId, refreshHash: hash(tokens.refreshToken), expiresAt: tokens.expiresAt }, context);
        return tokens;
    }

    function readToken(token: string, kind: 'access' | 'refresh') {
        try {
            return verifyJwt(token, kind, kind === 'access' ? config.accessSecret : config.refreshSecret);
        } catch {
            return invalidToken();
        }
    }

    return {
        async signup(email: string, password: string) {
            const passwordHash = await bcrypt.hash(password, 12);
            try {
                return await runRepositoryTransaction(async (client) => {
                    const user = await createUser(email, passwordHash, { client });
                    return { user, ...await startSession(user.id, { client }) };
                });
            } catch (error) {
                if (isPrismaUniqueConstraintError(error)) {
                    return throwAppError(MESSAGES.AUTH.EMAIL_ALREADY_REGISTERED, 'CONFLICT');
                }
                throw error;
            }
        },
        async login(email: string, password: string) {
            const user = await findUserByEmail(email);
            if (!user?.active || !await bcrypt.compare(password, user.passwordHash)) {
                return throwAppError(MESSAGES.AUTH.INVALID_CREDENTIALS, 'UNAUTHORIZED');
            }
            return { user: { id: user.id, email: user.email, active: user.active }, ...await startSession(user.id) };
        },
        async authenticate(token: string) {
            const { userId } = readToken(token, 'access');
            return await findActiveUser(userId) ?? invalidToken();
        },
        async refresh(token: string) {
            const { userId, sessionId, expiresAt } = readToken(token, 'refresh');
            const tokens = issueTokens(userId, sessionId, expiresAt);
            const rotated = await rotateSession(sessionId, userId, hash(token), hash(tokens.refreshToken));
            if (!rotated.count) {
                await revokeSession(sessionId, userId);
                return invalidToken();
            }
            return tokens;
        },
        async logout(token: string) {
            let session;
            try {
                session = verifyJwt(token, 'refresh', config.refreshSecret);
            } catch {
                return;
            }
            await revokeSession(session.sessionId, session.userId);
        }
    };
}

export type AuthService = ReturnType<typeof createAuthService>;
