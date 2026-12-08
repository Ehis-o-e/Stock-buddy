declare global {
    namespace Express {
        interface Request {
            user?: { id: string; email: string; active: boolean };
            validatedBody?: unknown;
            validatedParams?: unknown;
            validatedQuery?: unknown;
        }
    }
}
export {};
