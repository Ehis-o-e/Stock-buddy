export const getRateLimitConfig = () => {
    const hops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
    if (!Number.isSafeInteger(hops) || hops < 0) {
        throw new Error('TRUST_PROXY_HOPS must be a non-negative integer');
    }
    return { trustProxy: hops, windowMs: 15 * 60 * 1000 };
};
