import { getRepositoryClient, type RepositoryContext } from '@app-core/repository';

type NewSession = { id: string; userId: string; refreshHash: string; expiresAt: Date };

export const createSession = (data: NewSession, context?: RepositoryContext) =>
    getRepositoryClient(context).authSession.create({ data });

export const rotateSession = (id: string, userId: string, currentHash: string, nextHash: string) =>
    getRepositoryClient().authSession.updateMany({
        where: { id, userId, refreshHash: currentHash, revokedAt: null, expiresAt: { gt: new Date() },
            user: { active: true } },
        data: { refreshHash: nextHash }
    });

export const revokeSession = (id: string, userId: string) =>
    getRepositoryClient().authSession.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() }
    });
