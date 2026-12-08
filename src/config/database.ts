import prisma from '@app-core/db';

export const disconnectDatabase = () => prisma.$disconnect();
export const checkDatabase = () => prisma.$queryRaw`SELECT 1`;
