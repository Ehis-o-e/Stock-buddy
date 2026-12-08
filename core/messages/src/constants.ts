export const MESSAGES = {
    COMMON: {
        SUCCESS: 'Success',
        UNAUTHORIZED: 'Unauthorized',
        REQUEST_FAILED: 'Invalid request',
        INTERNAL_SERVER_ERROR: 'Internal server error'
    },
    AUTH: {
        INVALID_CREDENTIALS: 'Invalid email or password',
        INVALID_TOKEN: 'Invalid or expired token',
        EMAIL_ALREADY_REGISTERED: 'Email is already registered'
    }
} as const;
