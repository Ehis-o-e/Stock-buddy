import { getRepositoryClient, type RepositoryContext } from '@app-core/repository';

const publicUser = { id: true, email: true, active: true } as const;

export const createUser = (email: string, passwordHash: string, context: RepositoryContext) =>
    getRepositoryClient(context).user.create({ data: { email, passwordHash }, select: publicUser });

export const findUserByEmail = (email: string) =>
    getRepositoryClient().user.findUnique({ where: { email } });

export const findActiveUser = (id: string) =>
    getRepositoryClient().user.findUnique({ where: { id, active: true }, select: publicUser });
